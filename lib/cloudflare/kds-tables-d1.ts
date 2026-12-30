import {
  NOTHING_TO_RECALL_ERROR,
  type KdsOrderItemRow,
  type KdsOrderRow,
  type OrderItemStatus,
} from "@/lib/supabase/order-kds"
import {
  fromRealOrderType,
  type RealOrderStatus,
  type RealOrderType,
  type RealPaymentMethod,
} from "@/lib/supabase/order-mapping"
import type { TableInput, TableOccupancyStatus, TableRecord } from "@/lib/supabase/tables-data"

export class D1KdsError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = "D1KdsError"
    this.code = code
    this.status = status
  }
}

const VALID_ITEM_STATUSES: ReadonlySet<string> = new Set(["preparing", "ready", "served"])
const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(["cash", "stripe", "vnpay"])

type D1OrderQueryRow = {
  id: string
  order_type: RealOrderType
  table_id: string | null
  table_number: string | null
  status: RealOrderStatus
  payment_status: string
  payment_method: RealPaymentMethod | null
  total: number
  created_at: string
}

type D1OrderItemQueryRow = {
  id: string
  order_id: string
  name_vi: string
  name_en: string
  quantity: number
  unit_price: number
  note: string | null
  status: OrderItemStatus
  size_name: string | null
}

type D1OrderItemModifierRow = {
  order_item_id: string
  name_vi: string
  name_en: string
}

async function hydrateOrders(db: D1Database, orderRows: D1OrderQueryRow[]): Promise<KdsOrderRow[]> {
  if (orderRows.length === 0) return []

  const orderIds = orderRows.map((o) => o.id)
  const placeholders = orderIds.map(() => "?").join(", ")

  const itemsRes = await db
    .prepare(
      `SELECT oi.id, oi.order_id, mi.name_vi, mi.name_en, oi.quantity, oi.unit_price,
              oi.note, oi.status, s.name AS size_name
       FROM order_items oi
       JOIN menu_items mi ON mi.id = oi.menu_item_id
       LEFT JOIN menu_item_sizes s ON s.id = oi.size_id
       WHERE oi.order_id IN (${placeholders})`
    )
    .bind(...orderIds)
    .all<D1OrderItemQueryRow>()

  const itemRows = itemsRes.results ?? []
  const modifiersByItem = new Map<string, { nameVi: string; nameEn: string }[]>()

  if (itemRows.length > 0) {
    const itemIds = itemRows.map((i) => i.id)
    const itemPlaceholders = itemIds.map(() => "?").join(", ")
    const modsRes = await db
      .prepare(
        `SELECT oim.order_item_id, m.name_vi, m.name_en
         FROM order_item_modifiers oim
         JOIN modifiers m ON m.id = oim.modifier_id
         WHERE oim.order_item_id IN (${itemPlaceholders})`
      )
      .bind(...itemIds)
      .all<D1OrderItemModifierRow>()

    for (const mod of modsRes.results ?? []) {
      const list = modifiersByItem.get(mod.order_item_id) ?? []
      list.push({ nameVi: mod.name_vi, nameEn: mod.name_en })
      modifiersByItem.set(mod.order_item_id, list)
    }
  }

  const itemsByOrder = new Map<string, KdsOrderItemRow[]>()
  for (const oi of itemRows) {
    const list = itemsByOrder.get(oi.order_id) ?? []
    list.push({
      id: oi.id,
      nameVi: oi.name_vi,
      nameEn: oi.name_en,
      quantity: oi.quantity,
      unitPrice: oi.unit_price,
      note: oi.note,
      status: oi.status,
      sizeName: oi.size_name,
      modifierNames: modifiersByItem.get(oi.id) ?? [],
    })
    itemsByOrder.set(oi.order_id, list)
  }

  return orderRows.map((row) => ({
    id: row.id,
    orderType: fromRealOrderType(row.order_type),
    table: row.table_number ?? undefined,
    tableId: row.table_id ?? undefined,
    status: row.status,
    paymentStatus: row.payment_status,
    paymentMethod: row.payment_method,
    createdAt: Date.parse(row.created_at),
    items: itemsByOrder.get(row.id) ?? [],
    total: row.total,
  }))
}

export async function getD1KitchenOrders(db: D1Database): Promise<KdsOrderRow[]> {
  const res = await db
    .prepare(
      `SELECT o.id, o.order_type, o.table_id, t.table_number, o.status,
              o.payment_status, o.payment_method, o.total, o.created_at
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.status IN ('paid', 'preparing', 'ready', 'served')
       ORDER BY o.created_at ASC`
    )
    .all<D1OrderQueryRow>()
  return hydrateOrders(db, res.results ?? [])
}

export async function getD1PendingPaymentOrders(db: D1Database): Promise<KdsOrderRow[]> {
  const res = await db
    .prepare(
      `SELECT o.id, o.order_type, o.table_id, t.table_number, o.status,
              o.payment_status, o.payment_method, o.total, o.created_at
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.payment_method = 'cash'
         AND o.payment_status = 'pending'
         AND (o.status = 'pending_payment' OR (o.status = 'served' AND o.order_type = 'pickup'))
       ORDER BY o.created_at ASC`
    )
    .all<D1OrderQueryRow>()
  return hydrateOrders(db, res.results ?? [])
}

export async function advanceD1OrderItemStatus(
  db: D1Database,
  itemId: string,
  newStatus: OrderItemStatus
): Promise<void> {
  if (!VALID_ITEM_STATUSES.has(newStatus)) {
    throw new D1KdsError("invalid_status", "Invalid order item status.", 400)
  }
  await db.prepare("UPDATE order_items SET status = ? WHERE id = ?").bind(newStatus, itemId).run()
}

export async function markD1OrderItemsServed(db: D1Database, orderIds: string[]): Promise<void> {
  const cleanIds = Array.from(new Set(orderIds.filter((id) => id.trim().length > 0)))
  if (cleanIds.length === 0) return
  const placeholders = cleanIds.map(() => "?").join(", ")
  await db
    .prepare(`UPDATE order_items SET status = 'served' WHERE order_id IN (${placeholders}) AND status <> 'served'`)
    .bind(...cleanIds)
    .run()
}

export async function confirmD1TablePayment(
  db: D1Database,
  tableId: string,
  method: RealPaymentMethod = "cash"
): Promise<number> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }

  const res = await db
    .prepare(
      `UPDATE orders
       SET payment_method = ?,
           payment_status = 'paid',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE table_id = ? AND payment_status = 'pending'`
    )
    .bind(method, tableId)
    .run()

  return res.meta?.changes ?? 0
}

export async function confirmD1ServedPayment(
  db: D1Database,
  orderId: string,
  method: RealPaymentMethod = "cash"
): Promise<void> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }
  await db
    .prepare(
      `UPDATE orders
       SET payment_method = ?,
           payment_status = 'paid',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'served' AND payment_status = 'pending'`
    )
    .bind(method, orderId)
    .run()
}

export async function confirmD1CashPayment(db: D1Database, orderId: string): Promise<void> {
  await db
    .prepare(
      `UPDATE orders
       SET status = 'paid',
           payment_status = 'paid',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    )
    .bind(orderId)
    .run()
}

export async function recallD1LastCompletedOrder(db: D1Database): Promise<void> {
  const cutoffIso = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const candidate = await db
    .prepare(
      `SELECT id
       FROM orders
       WHERE status = 'completed'
         AND payment_status = 'paid'
         AND order_type = 'pickup'
         AND completed_at IS NOT NULL
         AND completed_at > ?
       ORDER BY completed_at DESC
       LIMIT 1`
    )
    .bind(cutoffIso)
    .first<{ id: string }>()

  if (!candidate) {
    throw new D1KdsError(NOTHING_TO_RECALL_ERROR, NOTHING_TO_RECALL_ERROR, 404)
  }

  await db.batch([
    db
      .prepare("UPDATE order_items SET status = 'ready' WHERE order_id = ? AND status = 'served'")
      .bind(candidate.id),
    db
      .prepare(
        "UPDATE orders SET status = 'ready', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
      )
      .bind(candidate.id),
  ])
}

type D1TableRow = {
  id: string
  table_number: string
  qr_code_token?: string
  location_vi: string
  location_en: string
  status: TableOccupancyStatus
  cleaning_notified_at: string | null
  scan_count: number
}

function mapTableRow(row: D1TableRow, includeQr: boolean): TableRecord {
  return {
    id: row.id,
    number: row.table_number,
    qrToken: includeQr ? row.qr_code_token : undefined,
    locationVi: row.location_vi,
    locationEn: row.location_en,
    status: row.status,
    cleaningNotifiedAt: row.cleaning_notified_at,
    scanCount: row.scan_count,
  }
}

function generateQrTokenHex(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

export async function getD1TablesWithQrTokens(db: D1Database): Promise<TableRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, table_number, qr_code_token, location_vi, location_en, status, cleaning_notified_at, scan_count
       FROM tables
       ORDER BY table_number ASC`
    )
    .all<D1TableRow>()
  return (res.results ?? []).map((row) => mapTableRow(row, true))
}

export async function getD1ActiveSessionTableIds(db: D1Database): Promise<string[]> {
  const res = await db
    .prepare("SELECT table_id FROM table_sessions WHERE status = 'active'")
    .all<{ table_id: string }>()
  return (res.results ?? []).map((row) => row.table_id)
}

export async function createD1Table(db: D1Database, input: TableInput): Promise<TableRecord> {
  const number = input.number.trim()
  if (!number) {
    throw new D1KdsError("invalid_input", "Table number is required.", 400)
  }
  const id = crypto.randomUUID()
  const qrToken = generateQrTokenHex()

  await db
    .prepare(
      `INSERT INTO tables (id, table_number, qr_code_token, location_vi, location_en, status)
       VALUES (?, ?, ?, ?, ?, 'available')`
    )
    .bind(id, number, qrToken, input.locationVi ?? "", input.locationEn ?? "")
    .run()

  return {
    id,
    number,
    qrToken,
    locationVi: input.locationVi ?? "",
    locationEn: input.locationEn ?? "",
    status: "available",
    cleaningNotifiedAt: null,
    scanCount: 0,
  }
}

export async function updateD1Table(
  db: D1Database,
  id: string,
  patch: { number?: string; locationVi?: string; locationEn?: string }
): Promise<TableRecord> {
  const existing = await db
    .prepare(
      `SELECT id, table_number, qr_code_token, location_vi, location_en, status, cleaning_notified_at, scan_count
       FROM tables
       WHERE id = ?`
    )
    .bind(id)
    .first<D1TableRow>()

  if (!existing) {
    throw new D1KdsError("not_found", "Table not found.", 404)
  }

  const nextNumber = patch.number !== undefined ? patch.number.trim() : existing.table_number
  if (!nextNumber) {
    throw new D1KdsError("invalid_input", "Table number cannot be empty.", 400)
  }
  const nextLocationVi = patch.locationVi !== undefined ? patch.locationVi : existing.location_vi
  const nextLocationEn = patch.locationEn !== undefined ? patch.locationEn : existing.location_en

  await db
    .prepare("UPDATE tables SET table_number = ?, location_vi = ?, location_en = ? WHERE id = ?")
    .bind(nextNumber, nextLocationVi, nextLocationEn, id)
    .run()

  return mapTableRow(
    {
      ...existing,
      table_number: nextNumber,
      location_vi: nextLocationVi,
      location_en: nextLocationEn,
    },
    true
  )
}

export async function regenerateD1TableQrToken(db: D1Database, id: string): Promise<TableRecord> {
  const nextToken = generateQrTokenHex()
  const row = await db
    .prepare(
      `UPDATE tables
       SET qr_code_token = ?
       WHERE id = ?
       RETURNING id, table_number, qr_code_token, location_vi, location_en, status, cleaning_notified_at, scan_count`
    )
    .bind(nextToken, id)
    .first<D1TableRow>()

  if (!row) {
    throw new D1KdsError("not_found", `table ${id} not found`, 404)
  }
  return mapTableRow(row, true)
}
