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
import { D1DomainError } from "./d1-error"

export class D1KdsError extends D1DomainError {
  constructor(code: string, message: string, status: number) {
    super(code, message, status)
    this.name = "D1KdsError"
  }
}

const VALID_ITEM_STATUSES: ReadonlySet<string> = new Set(["preparing", "ready", "served"])
const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(["cash", "qr", "stripe", "vnpay"])
const MANAGER_OR_ADMIN_ROLES: ReadonlySet<string> = new Set(["manager", "admin"])
const MIN_CANCEL_REASON_LENGTH = 3
const MAX_CANCEL_REASON_LENGTH = 300
// Cloudflare D1 caps bound SQL parameters at 100 per statement; chunk IN (...) lists safely below it.
const D1_IN_CLAUSE_CHUNK_SIZE = 80
const MAX_REVENUE_RANGE_MS = 93 * 24 * 60 * 60 * 1000

export type PaymentAuditActor = {
  actorUserId?: string | null
  actorName?: string | null
  actorRole?: string | null
  amountReceived?: number | null
}

export type CancelOrderInput = {
  actorUserId: string
  actorName: string
  actorRole: string
  reason: string
}

function resolveAmountReceived(expectedTotal: number, rawAmount?: number | null): number {
  if (rawAmount === undefined || rawAmount === null) {
    return expectedTotal
  }
  if (typeof rawAmount !== "number" || !Number.isFinite(rawAmount) || !Number.isInteger(rawAmount)) {
    throw new D1KdsError("invalid_amount_received", "Amount received must be a whole number.", 400)
  }
  if (rawAmount < expectedTotal) {
    throw new D1KdsError(
      "insufficient_amount_received",
      "Amount received cannot be less than the order total.",
      400
    )
  }
  return rawAmount
}

function buildAuditInsertStatement(
  db: D1Database,
  params: {
    orderId: string
    tableId: string | null
    action: "payment_confirmed" | "order_cancelled"
    actorUserId?: string | null
    actorName?: string | null
    actorRole?: string | null
    paymentMethod?: string | null
    expectedAmount: number
    amountReceived?: number | null
    reason?: string | null
    metadata?: Record<string, unknown> | null
  }
): D1PreparedStatement {
  const actorName = params.actorName?.trim() || "Staff"
  const actorRole = params.actorRole?.trim() || "staff"
  const changeAmount =
    params.amountReceived !== undefined && params.amountReceived !== null
      ? Math.max(0, params.amountReceived - params.expectedAmount)
      : null
  return db
    .prepare(
      `INSERT INTO order_audit_logs
         (id, order_id, table_id, action, actor_user_id, actor_name, actor_role,
          payment_method, expected_amount, amount_received, change_amount, reason, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      params.orderId,
      params.tableId,
      params.action,
      params.actorUserId ?? null,
      actorName,
      actorRole,
      params.paymentMethod ?? null,
      params.expectedAmount,
      params.amountReceived ?? null,
      changeAmount,
      params.reason ?? null,
      params.metadata ? JSON.stringify(params.metadata) : null
    )
}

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
  paid_by?: string | null
  paid_by_name?: string | null
  amount_received?: number | null
  cancelled_at?: string | null
  cancelled_by_name?: string | null
  cancel_reason?: string | null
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
    paidBy: row.paid_by ?? null,
    paidByName: row.paid_by_name ?? null,
    amountReceived: row.amount_received ?? null,
    cancelledAt: row.cancelled_at ? Date.parse(row.cancelled_at) : undefined,
    cancelledByName: row.cancelled_by_name ?? null,
    cancelReason: row.cancel_reason ?? null,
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
  const updated = await db
    .prepare(
      `UPDATE orders
       SET status = 'preparing',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'paid'
       RETURNING id`
    )
    .bind(id)
    .first<{ id: string }>()

  if (updated) return

  // If the order was cancelled by the guest milliseconds before staff tapped Confirm,
  // reject explicitly so the KDS refreshes instead of silently pretending it started.
  const existing = await db
    .prepare("SELECT status FROM orders WHERE id = ?")
    .bind(id)
    .first<{ status: string }>()
  if (existing?.status === "cancelled") {
    throw new D1KdsError("order_already_cancelled", "Order was already cancelled.", 409)
  }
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
              o.payment_status, o.payment_method, o.total, o.created_at, o.paid_at,
              o.paid_by, o.paid_by_name, o.amount_received
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.payment_status = 'paid'
         AND o.status <> 'cancelled'
         AND COALESCE(o.paid_at, o.created_at) >= ?
         AND COALESCE(o.paid_at, o.created_at) < ?
       ORDER BY COALESCE(o.paid_at, o.created_at) DESC`
    )
    .bind(new Date(fromMs).toISOString(), new Date(toMs).toISOString())
    .all<D1OrderQueryRow>()

  return hydrateOrders(db, res.results ?? [])
}

/**
 * Cancelled orders within [fromIso, toIso) for manager/admin fraud & loss audit on /admin/revenue.
 */
export async function getD1CancelledOrders(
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
              o.payment_status, o.payment_method, o.total, o.created_at, o.paid_at,
              o.cancelled_at, o.cancelled_by_name, o.cancel_reason
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.status = 'cancelled'
         AND COALESCE(o.cancelled_at, o.updated_at, o.created_at) >= ?
         AND COALESCE(o.cancelled_at, o.updated_at, o.created_at) < ?
       ORDER BY COALESCE(o.cancelled_at, o.updated_at, o.created_at) DESC`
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
  method: RealPaymentMethod = "cash",
  audit: PaymentAuditActor = {}
): Promise<number> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }

  const pendingRes = await db
    .prepare(
      `SELECT id, total
       FROM orders
       WHERE table_id = ? AND payment_status = 'pending' AND status <> 'cancelled'
       ORDER BY created_at ASC`
    )
    .bind(tableId)
    .all<{ id: string; total: number }>()
  const pendingOrders = pendingRes.results ?? []
  if (pendingOrders.length === 0) return 0

  const expectedTotal = pendingOrders.reduce((sum, row) => sum + row.total, 0)
  const amountReceived = resolveAmountReceived(expectedTotal, audit.amountReceived)
  const actorUserId = audit.actorUserId ?? null
  const actorName = audit.actorName?.trim() || null

  const statements: D1PreparedStatement[] = pendingOrders.map((row, idx) =>
    db
      .prepare(
        `UPDATE orders
         SET payment_method = ?,
             payment_status = 'paid',
             paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
             paid_by = ?,
             paid_by_name = ?,
             amount_received = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
      )
      // Each Round records its own total; the first also carries the change, so the rows sum to the cash handed over.
      .bind(method, actorUserId, actorName, idx === 0 ? row.total + amountReceived - expectedTotal : row.total, row.id)
  )

  statements.push(
    buildAuditInsertStatement(db, {
      orderId: pendingOrders[0]!.id,
      tableId,
      action: "payment_confirmed",
      actorUserId,
      actorName,
      actorRole: audit.actorRole,
      paymentMethod: method,
      expectedAmount: expectedTotal,
      amountReceived,
      metadata: {
        scope: "table",
        settledOrderIds: pendingOrders.map((o) => o.id),
      },
    })
  )

  await db.batch(statements)
  return pendingOrders.length
}

/**
 * Per-order settlement for KDS ("Sẵn sàng" -> QR / Tiền mặt).
 * Marks ONLY the specified order as paid with the chosen method, stamps paid_at &
 * payment audit fields (actor + amount_received), and appends an immutable audit log.
 */
export async function confirmD1OrderPayment(
  db: D1Database,
  orderId: string,
  method: RealPaymentMethod = "cash",
  audit: PaymentAuditActor = {}
): Promise<number> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }
  const id = orderId.trim()
  if (!id) {
    throw new D1KdsError("invalid_order_id", "Order ID is required.", 400)
  }

  const order = await db
    .prepare(
      `SELECT id, table_id, total
       FROM orders
       WHERE id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
    )
    .bind(id)
    .first<{ id: string; table_id: string | null; total: number }>()
  if (!order) return 0

  const amountReceived = resolveAmountReceived(order.total, audit.amountReceived)
  const actorUserId = audit.actorUserId ?? null
  const actorName = audit.actorName?.trim() || null

  const results = await db.batch([
    db
      .prepare(
        `UPDATE orders
         SET payment_method = ?,
             payment_status = 'paid',
             paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
             paid_by = ?,
             paid_by_name = ?,
             amount_received = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
      )
      .bind(method, actorUserId, actorName, amountReceived, id),
    buildAuditInsertStatement(db, {
      orderId: order.id,
      tableId: order.table_id,
      action: "payment_confirmed",
      actorUserId,
      actorName,
      actorRole: audit.actorRole,
      paymentMethod: method,
      expectedAmount: order.total,
      amountReceived,
      metadata: { scope: "order" },
    }),
  ])

  return results[0]?.meta?.changes ?? 0
}

/**
 * Consolidates one or more unpaid orders from the same table into a single
 * primary order (earliest created_at) and marks it paid with the chosen method
 * plus immutable payment audit logging (who confirmed, amount received, merged round IDs).
 */
export async function confirmD1ConsolidatedOrderPayment(
  db: D1Database,
  orderIds: string[],
  method: RealPaymentMethod = "cash",
  audit: PaymentAuditActor = {}
): Promise<{ primaryOrderId: string; mergedCount: number }> {
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new D1KdsError("invalid_payment_method", "Invalid payment method.", 400)
  }

  const uniqueIds = Array.from(new Set(orderIds.map((id) => id.trim()).filter((id) => id.length > 0)))
  if (uniqueIds.length === 0) {
    throw new D1KdsError("invalid_order_id", "At least one order ID is required.", 400)
  }

  if (uniqueIds.length === 1) {
    const updated = await confirmD1OrderPayment(db, uniqueIds[0]!, method, audit)
    return { primaryOrderId: uniqueIds[0]!, mergedCount: updated }
  }

  const placeholders = uniqueIds.map(() => "?").join(", ")
  const rowsRes = await db
    .prepare(
      `SELECT id, table_id, subtotal, discount_amount, tax_amount, total, created_at
       FROM orders
       WHERE id IN (${placeholders}) AND payment_status = 'pending' AND status <> 'cancelled'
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
    const amountReceived = resolveAmountReceived(grandTotal, audit.amountReceived)
    const actorUserId = audit.actorUserId ?? null
    const actorName = audit.actorName?.trim() || null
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
               -- Moved items keep their own status; re-derive the ticket status like
               -- trg_order_items_sync_order_status so unmade drinks stay on the KDS.
               status = CASE
                 WHEN status NOT IN ('preparing', 'ready', 'served') THEN status
                 WHEN NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = orders.id AND status <> 'served') THEN 'served'
                 WHEN EXISTS (SELECT 1 FROM order_items WHERE order_id = orders.id AND status = 'preparing') THEN 'preparing'
                 ELSE 'ready'
               END,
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
               paid_by = ?,
               paid_by_name = ?,
               amount_received = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
        )
        .bind(method, actorUserId, actorName, amountReceived, primary.id),
      buildAuditInsertStatement(db, {
        orderId: primary.id,
        tableId: primary.table_id,
        action: "payment_confirmed",
        actorUserId,
        actorName,
        actorRole: audit.actorRole,
        paymentMethod: method,
        expectedAmount: grandTotal,
        amountReceived,
        metadata: {
          scope: "consolidated",
          mergedOrderIds: rows.map((r) => ({ id: r.id, total: r.total })),
        },
      }),
    ])

    return { primaryOrderId: primary.id, mergedCount: rows.length }
  }

  const updated = await confirmD1OrderPayment(db, primary.id, method, audit)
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

export async function confirmD1CashPayment(
  db: D1Database,
  orderId: string,
  audit: PaymentAuditActor = {}
): Promise<void> {
  const order = await db
    .prepare(
      `SELECT id, table_id, total
       FROM orders
       WHERE id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
    )
    .bind(orderId)
    .first<{ id: string; table_id: string | null; total: number }>()
  if (!order) return

  const amountReceived = resolveAmountReceived(order.total, audit.amountReceived)
  const actorUserId = audit.actorUserId ?? null
  const actorName = audit.actorName?.trim() || null

  await db.batch([
    db
      .prepare(
        `UPDATE orders
         SET status = 'paid',
             payment_status = 'paid',
             paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
             paid_by = ?,
             paid_by_name = ?,
             amount_received = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
      )
      .bind(actorUserId, actorName, amountReceived, orderId),
    buildAuditInsertStatement(db, {
      orderId: order.id,
      tableId: order.table_id,
      action: "payment_confirmed",
      actorUserId,
      actorName,
      actorRole: audit.actorRole,
      paymentMethod: "cash",
      expectedAmount: order.total,
      amountReceived,
      metadata: { scope: "legacy_cash" },
    }),
  ])
}

/**
 * Cancels an unpaid order with strict anti-fraud guardrails:
 * - Mandatory non-empty reason (3..300 chars).
 * - Paid (`payment_status = 'paid'`) or `completed` orders are NEVER cancellable (`409`).
 * - `served` (already handed to customer) unpaid orders require `manager` or `admin` (`403`).
 * - Conditional atomic UPDATE prevents race conditions against simultaneous payment.
 * - Appends an immutable `order_cancelled` record to `order_audit_logs`.
 * - Trigger `trg_orders_table_cleaning_update` returns the table to `available` and closes
 *   the active `table_session` once no other active orders remain on that table.
 */
export async function cancelD1Order(
  db: D1Database,
  orderId: string,
  input: CancelOrderInput
): Promise<{ orderId: string; priorStatus: RealOrderStatus }> {
  const id = orderId.trim()
  if (!id) {
    throw new D1KdsError("invalid_order_id", "Order ID is required.", 400)
  }

  const reason = input.reason.trim()
  if (reason.length < MIN_CANCEL_REASON_LENGTH || reason.length > MAX_CANCEL_REASON_LENGTH) {
    throw new D1KdsError(
      "cancel_reason_required",
      "A cancellation reason (3–300 characters) is required.",
      400
    )
  }

  const order = await db
    .prepare(
      `SELECT id, table_id, table_session_id, status, payment_status, total
       FROM orders
       WHERE id = ?`
    )
    .bind(id)
    .first<{
      id: string
      table_id: string | null
      table_session_id: string | null
      status: RealOrderStatus
      payment_status: string
      total: number
    }>()

  if (!order) {
    throw new D1KdsError("order_not_found", "Order not found.", 404)
  }
  if (order.status === "cancelled") {
    throw new D1KdsError("already_cancelled", "Order has already been cancelled.", 409)
  }
  if (order.payment_status === "paid" || order.status === "completed") {
    throw new D1KdsError(
      "cannot_cancel_paid_order",
      "Paid or completed orders cannot be cancelled.",
      409
    )
  }
  if (order.status === "served" && !MANAGER_OR_ADMIN_ROLES.has(input.actorRole)) {
    throw new D1KdsError(
      "manager_required_for_served_cancel",
      "Only a manager or admin can cancel an order after it has been served.",
      403
    )
  }

  const updated = await db
    .prepare(
      `UPDATE orders
       SET status = 'cancelled',
           payment_status = 'failed',
           cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           cancelled_by = ?,
           cancelled_by_name = ?,
           cancel_reason = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?
         AND payment_status <> 'paid'
         AND status NOT IN ('completed', 'cancelled')
       RETURNING id`
    )
    .bind(input.actorUserId, input.actorName.trim() || "Staff", reason, id)
    .first<{ id: string }>()

  if (!updated) {
    throw new D1KdsError(
      "cannot_cancel_paid_order",
      "Order state changed before cancellation could complete.",
      409
    )
  }

  const followUps: D1PreparedStatement[] = [
    buildAuditInsertStatement(db, {
      orderId: order.id,
      tableId: order.table_id,
      action: "order_cancelled",
      actorUserId: input.actorUserId,
      actorName: input.actorName,
      actorRole: input.actorRole,
      expectedAmount: order.total,
      reason,
      metadata: { priorStatus: order.status },
    }),
  ]
  if (order.table_session_id) {
    followUps.push(
      db
        .prepare("UPDATE table_sessions SET payment_pending = 0 WHERE id = ? AND status = 'active'")
        .bind(order.table_session_id)
    )
  }
  await db.batch(followUps)

  return { orderId: order.id, priorStatus: order.status }
}

export async function recallD1LastCompletedOrder(db: D1Database): Promise<void> {
  const cutoffIso = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const candidate = await db
    .prepare(
      `SELECT id, table_id
       FROM orders
       WHERE status = 'completed'
         AND payment_status = 'paid'
         AND completed_at IS NOT NULL
         AND completed_at > ?
       ORDER BY completed_at DESC
       LIMIT 1`
    )
    .bind(cutoffIso)
    .first<{ id: string; table_id: string | null }>()

  if (!candidate) {
    throw new D1KdsError(NOTHING_TO_RECALL_ERROR, NOTHING_TO_RECALL_ERROR, 404)
  }

  // A dine-in ticket's completion closed its Table Session. If new guests already opened a
  // session at that Table, handing the recalled ticket over again would close theirs too.
  if (candidate.table_id) {
    const reoccupied = await db
      .prepare("SELECT id FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
      .bind(candidate.table_id)
      .first<{ id: string }>()
    if (reoccupied) {
      throw new D1KdsError("recall_table_reoccupied", "The Table already has new guests; recall is blocked.", 409)
    }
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
