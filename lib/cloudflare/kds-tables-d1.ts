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
const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(["cash", "qr", "stripe", "vnpay"])
// Cloudflare D1 caps bound SQL parameters at 100 per statement; chunk IN (...) lists safely below it.
const D1_IN_CLAUSE_CHUNK_SIZE = 80
const MAX_REVENUE_RANGE_MS = 93 * 24 * 60 * 60 * 1000

function chunkArray<T>(items: readonly T[], size = D1_IN_CLAUSE_CHUNK_SIZE): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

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
  paid_at: string | null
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
  const itemRows: D1OrderItemQueryRow[] = []
  for (const idChunk of chunkArray(orderIds)) {
    const placeholders = idChunk.map(() => "?").join(", ")
    const itemsRes = await db
      .prepare(
        `SELECT oi.id, oi.order_id, mi.name_vi, mi.name_en, oi.quantity, oi.unit_price,
                oi.note, oi.status, s.name AS size_name
         FROM order_items oi
         JOIN menu_items mi ON mi.id = oi.menu_item_id
         LEFT JOIN menu_item_sizes s ON s.id = oi.size_id
         WHERE oi.order_id IN (${placeholders})`
      )
      .bind(...idChunk)
      .all<D1OrderItemQueryRow>()
    if (itemsRes.results?.length) {
      itemRows.push(...itemsRes.results)
    }
  }

  const modifiersByItem = new Map<string, { nameVi: string; nameEn: string }[]>()

  if (itemRows.length > 0) {
    const itemIds = itemRows.map((i) => i.id)
    for (const itemChunk of chunkArray(itemIds)) {
      const itemPlaceholders = itemChunk.map(() => "?").join(", ")
      const modsRes = await db
        .prepare(
          `SELECT oim.order_item_id, m.name_vi, m.name_en
           FROM order_item_modifiers oim
           JOIN modifiers m ON m.id = oim.modifier_id
           WHERE oim.order_item_id IN (${itemPlaceholders})`
        )
        .bind(...itemChunk)
        .all<D1OrderItemModifierRow>()

      for (const mod of modsRes.results ?? []) {
        const list = modifiersByItem.get(mod.order_item_id) ?? []
        list.push({ nameVi: mod.name_vi, nameEn: mod.name_en })
        modifiersByItem.set(mod.order_item_id, list)
      }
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
    paidAt: row.paid_at ? Date.parse(row.paid_at) : undefined,
    items: itemsByOrder.get(row.id) ?? [],
    total: row.total,
  }))
}

export async function getD1KitchenOrders(db: D1Database): Promise<KdsOrderRow[]> {
  const res = await db
    .prepare(
      `SELECT o.id, o.order_type, o.table_id, t.table_number, o.status,
              o.payment_status, o.payment_method, o.total, o.created_at, o.paid_at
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
              o.payment_status, o.payment_method, o.total, o.created_at, o.paid_at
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

/**
 * Staff accepts a new ticket ("Mới" -> "Đang pha"): moves only a still-new (`paid`)
 * order to `preparing` without touching item statuses. Idempotent.
 */
export async function confirmD1KitchenOrder(db: D1Database, orderId: string): Promise<void> {
  const id = orderId.trim()
  if (!id) {
    throw new D1KdsError("invalid_order_id", "Order ID is required.", 400)
  }
  await db
    .prepare(
      `UPDATE orders
       SET status = 'preparing',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'paid'`
    )
    .bind(id)
    .run()
}

/**
 * Paid orders settled within [fromIso, toIso) (by paid_at, falling back to created_at)
 * for the /admin/revenue report.
 */
export async function getD1PaidOrders(
  db: D1Database,
  fromIso: string,
  toIso: string
): Promise<KdsOrderRow[]> {
  const fromMs = Date.parse(fromIso)
  const toMs = Date.parse(toIso)
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
    throw new D1KdsError("invalid_range", "Valid from and to ISO timestamps are required.", 400)
  }
  if (toMs - fromMs > MAX_REVENUE_RANGE_MS) {
    throw new D1KdsError("range_too_large", "Date range cannot exceed 93 days.", 400)
  }

  const res = await db
    .prepare(
      `SELECT o.id, o.order_type, o.table_id, t.table_number, o.status,
              o.payment_status, o.payment_method, o.total, o.created_at, o.paid_at
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.payment_status = 'paid'
         AND COALESCE(o.paid_at, o.created_at) >= ?
         AND COALESCE(o.paid_at, o.created_at) < ?
       ORDER BY COALESCE(o.paid_at, o.created_at) DESC`
    )
    .bind(new Date(fromMs).toISOString(), new Date(toMs).toISOString())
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
  for (const idChunk of chunkArray(cleanIds)) {
    const placeholders = idChunk.map(() => "?").join(", ")
    await db
      .prepare(`UPDATE order_items SET status = 'served' WHERE order_id IN (${placeholders}) AND status <> 'served'`)
      .bind(...idChunk)
      .run()
  }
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
           paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE table_id = ? AND payment_status = 'pending'`
    )
    .bind(method, tableId)
    .run()

  return res.meta?.changes ?? 0
}

/**
 * Per-order settlement for KDS ("Sẵn sàng" -> QR / Tiền mặt).
 * Marks ONLY the specified order as paid with the chosen method and stamps paid_at.
 * The existing trg_orders_complete_when_served_and_paid trigger auto-completes the order
 * and closes the table session / flips table to cleaning only once the last active order finishes.
 */
export async function confirmD1OrderPayment(
  db: D1Database,
  orderId: string,
  method: RealPaymentMethod = "cash"
): Promise<number> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }
  const id = orderId.trim()
  if (!id) {
    throw new D1KdsError("invalid_order_id", "Order ID is required.", 400)
  }

  const res = await db
    .prepare(
      `UPDATE orders
       SET payment_method = ?,
           payment_status = 'paid',
           paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND payment_status = 'pending'`
    )
    .bind(method, id)
    .run()

  return res.meta?.changes ?? 0
}

/**
 * Consolidates one or more unpaid orders from the same table into a single
 * primary order (earliest created_at) and marks it paid with the chosen method.
 * Moves all order_items and table_round_submissions onto the primary order,
 * sums subtotal/discount/tax/total, deletes empty secondary shells, and triggers
 * auto-completion + table session closing once no other active orders remain.
 */
export async function confirmD1ConsolidatedOrderPayment(
  db: D1Database,
  orderIds: string[],
  method: RealPaymentMethod = "cash"
): Promise<{ primaryOrderId: string; mergedCount: number }> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }

  const uniqueIds = Array.from(new Set(orderIds.map((id) => id.trim()).filter((id) => id.length > 0)))
  if (uniqueIds.length === 0) {
    throw new D1KdsError("invalid_order_id", "At least one order ID is required.", 400)
  }

  if (uniqueIds.length === 1) {
    const updated = await confirmD1OrderPayment(db, uniqueIds[0]!, method)
    return { primaryOrderId: uniqueIds[0]!, mergedCount: updated }
  }

  const placeholders = uniqueIds.map(() => "?").join(", ")
  const rowsRes = await db
    .prepare(
      `SELECT id, table_id, subtotal, discount_amount, tax_amount, total, created_at
       FROM orders
       WHERE id IN (${placeholders}) AND payment_status = 'pending'
       ORDER BY created_at ASC, rowid ASC`
    )
    .bind(...uniqueIds)
    .all<{
      id: string
      table_id: string | null
      subtotal: number
      discount_amount: number
      tax_amount: number
      total: number
      created_at: string
    }>()

  const rows = rowsRes.results ?? []
  if (rows.length === 0) {
    return { primaryOrderId: uniqueIds[0]!, mergedCount: 0 }
  }

  const primary = rows[0]!
  const secondaries = rows.slice(1)

  if (secondaries.length > 0) {
    if (!primary.table_id || secondaries.some((row) => row.table_id !== primary.table_id)) {
      throw new D1KdsError(
        "cross_table_merge",
        "Only unpaid orders from the same table can be merged.",
        400
      )
    }

    const totalSubtotal = rows.reduce((sum, r) => sum + r.subtotal, 0)
    const totalDiscount = rows.reduce((sum, r) => sum + r.discount_amount, 0)
    const totalTax = rows.reduce((sum, r) => sum + r.tax_amount, 0)
    const grandTotal = rows.reduce((sum, r) => sum + r.total, 0)
    const secondaryIds = secondaries.map((r) => r.id)
    const secPlaceholders = secondaryIds.map(() => "?").join(", ")

    await db.batch([
      db
        .prepare(`UPDATE order_items SET order_id = ? WHERE order_id IN (${secPlaceholders})`)
        .bind(primary.id, ...secondaryIds),
      db
        .prepare(`UPDATE table_round_submissions SET order_id = ? WHERE order_id IN (${secPlaceholders})`)
        .bind(primary.id, ...secondaryIds),
      db
        .prepare(
          `UPDATE orders
           SET subtotal = ?,
               discount_amount = ?,
               tax_amount = ?,
               total = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        )
        .bind(totalSubtotal, totalDiscount, totalTax, grandTotal, primary.id),
      db.prepare(`DELETE FROM orders WHERE id IN (${secPlaceholders})`).bind(...secondaryIds),
      db
        .prepare(
          `UPDATE orders
           SET payment_method = ?,
               payment_status = 'paid',
               paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND payment_status = 'pending'`
        )
        .bind(method, primary.id),
    ])

    return { primaryOrderId: primary.id, mergedCount: rows.length }
  }

  const updated = await confirmD1OrderPayment(db, primary.id, method)
  return { primaryOrderId: primary.id, mergedCount: updated }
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
           paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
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
           paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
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
