import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"
import { D1DomainError } from "./d1-error"
import type { TableOccupancyStatus, TableRecord } from "@/lib/supabase/tables-data"
import type {
  AddCartItemInput,
  PlaceTableRoundResult,
  TableSession,
  TableSessionCartItem,
  TableSessionRound,
  TableSessionRoundItem,
} from "@/lib/supabase/table-session-data"

const MAX_CART_LINES_PER_SESSION = 40
const MAX_ITEM_QUANTITY = 99

export class D1TableSessionError extends D1DomainError {
  constructor(code: string, message: string, status: number) {
    super(code, message, status)
    this.name = "D1TableSessionError"
  }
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

function mapTable(row: D1TableRow, includeQrToken: boolean): TableRecord {
  return {
    id: row.id,
    number: row.table_number,
    qrToken: includeQrToken ? row.qr_code_token : undefined,
    locationVi: row.location_vi,
    locationEn: row.location_en,
    status: row.status,
    cleaningNotifiedAt: row.cleaning_notified_at,
    scanCount: row.scan_count,
  }
}

export async function getD1TableByQrToken(db: D1Database, qrToken: string): Promise<TableRecord | null> {
  const token = qrToken.trim()
  if (!token) return null
  const row = await db
    .prepare(
      `SELECT id, table_number, qr_code_token, location_vi, location_en, status, cleaning_notified_at, scan_count
       FROM tables
       WHERE qr_code_token = ?`
    )
    .bind(token)
    .first<D1TableRow>()
  return row ? mapTable(row, true) : null
}

/** Atomically increments scan_count and returns only the 7 safe columns (never qr_code_token). */
export async function incrementD1TableScanCount(db: D1Database, tableId: string): Promise<TableRecord> {
  const row = await db
    .prepare(
      `UPDATE tables
       SET scan_count = scan_count + 1
       WHERE id = ?
       RETURNING id, table_number, location_vi, location_en, status, cleaning_notified_at, scan_count`
    )
    .bind(tableId)
    .first<D1TableRow>()
  if (!row) {
    throw new D1TableSessionError("table_not_found", `table ${tableId} not found`, 404)
  }
  return mapTable(row, false)
}

/**
 * Atomically authorizes via `qr_code_token` and increments `scan_count` in a single D1 round-trip,
 * returning only the 7 safe columns (never `qr_code_token`).
 */
export async function incrementD1TableScanCountByQrToken(
  db: D1Database,
  qrToken: string
): Promise<TableRecord> {
  const token = qrToken.trim()
  if (!token) {
    throw new D1TableSessionError("table_not_found", "table_not_found", 404)
  }
  const row = await db
    .prepare(
      `UPDATE tables
       SET scan_count = scan_count + 1
       WHERE qr_code_token = ?
       RETURNING id, table_number, location_vi, location_en, status, cleaning_notified_at, scan_count`
    )
    .bind(token)
    .first<D1TableRow>()
  if (!row) {
    throw new D1TableSessionError("table_not_found", "table_not_found", 404)
  }
  return mapTable(row, false)
}

async function resolveTableByToken(db: D1Database, qrToken: string): Promise<D1TableRow> {
  const row = await db
    .prepare(
      `SELECT id, table_number, location_vi, location_en, status, cleaning_notified_at, scan_count
       FROM tables
       WHERE qr_code_token = ?`
    )
    .bind(qrToken.trim())
    .first<D1TableRow>()
  if (!row) {
    throw new D1TableSessionError("table_not_found", "table_not_found", 404)
  }
  return row
}

type D1SessionRow = {
  id: string
  table_id: string
  status: string
  payment_pending: number
  checkout_promo_code: string | null
  checkout_discount_amount: number
}

type D1CartRow = {
  id: string
  menu_item_id: string
  name_vi: string
  name_en: string
  size_id: string | null
  modifier_ids_json: string
  note: string | null
  unit_price: number
  quantity: number
  version: number
}

type D1OrderSummaryRow = {
  id: string
  created_at: string
  status: string
  payment_status: string
  payment_method: RealPaymentMethod | null
  subtotal: number
  tax_amount: number
  total: number
}

type D1OrderItemSummaryRow = {
  id: string
  order_id: string
  name_vi: string
  name_en: string
  quantity: number
  unit_price: number
  note: string | null
}

function parseModifierIdsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []
  } catch {
    return []
  }
}

export async function getD1TableSession(db: D1Database, qrToken: string): Promise<TableSession> {
  const table = await resolveTableByToken(db, qrToken)

  const session = await db
    .prepare(
      `SELECT id, table_id, status, payment_pending, checkout_promo_code, checkout_discount_amount
       FROM table_sessions
       WHERE table_id = ? AND status = 'active'
       LIMIT 1`
    )
    .bind(table.id)
    .first<D1SessionRow>()

  if (!session) {
    return {
      sessionId: null,
      hasSession: false,
      paymentPending: false,
      checkoutPromoCode: null,
      checkoutDiscountAmount: 0,
      cartItems: [],
      rounds: [],
      unpaidTotal: 0,
    }
  }

  const [cartRes, ordersRes, orderItemsRes] = await Promise.all([
    db
      .prepare(
        `SELECT ci.id, ci.menu_item_id, mi.name_vi, mi.name_en, ci.size_id,
                ci.modifier_ids_json, ci.note, ci.unit_price, ci.quantity, ci.version
         FROM table_cart_items ci
         JOIN menu_items mi ON mi.id = ci.menu_item_id
         WHERE ci.table_session_id = ?
         ORDER BY ci.updated_at ASC`
      )
      .bind(session.id)
      .all<D1CartRow>(),
    db
      .prepare(
        `SELECT id, created_at, status, payment_status, payment_method, subtotal, tax_amount, total
         FROM orders
         WHERE table_session_id = ?
         ORDER BY created_at ASC`
      )
      .bind(session.id)
      .all<D1OrderSummaryRow>(),
    db
      .prepare(
        `SELECT oi.id, oi.order_id, mi.name_vi, mi.name_en, oi.quantity, oi.unit_price, oi.note
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN menu_items mi ON mi.id = oi.menu_item_id
         WHERE o.table_session_id = ?`
      )
      .bind(session.id)
      .all<D1OrderItemSummaryRow>(),
  ])

  const cartItems: TableSessionCartItem[] = (cartRes.results ?? []).map((row) => ({
    id: row.id,
    menuItemId: row.menu_item_id,
    nameVi: row.name_vi,
    nameEn: row.name_en,
    sizeId: row.size_id,
    modifierIds: parseModifierIdsJson(row.modifier_ids_json),
    note: row.note,
    unitPrice: row.unit_price,
    quantity: row.quantity,
    version: row.version,
  }))

  const itemsByOrder = new Map<string, TableSessionRoundItem[]>()
  for (const row of orderItemsRes.results ?? []) {
    const list = itemsByOrder.get(row.order_id) ?? []
    list.push({
      id: row.id,
      nameVi: row.name_vi,
      nameEn: row.name_en,
      quantity: row.quantity,
      unitPrice: row.unit_price,
      note: row.note,
    })
    itemsByOrder.set(row.order_id, list)
  }

  let unpaidTotal = 0
  const rounds: TableSessionRound[] = (ordersRes.results ?? []).map((o) => {
    if (o.payment_status === "pending" && o.status !== "cancelled") unpaidTotal += o.total
    return {
      id: o.id,
      createdAt: Date.parse(o.created_at),
      status: o.status,
      paymentStatus: o.payment_status,
      paymentMethod: o.payment_method,
      subtotal: o.subtotal,
      taxAmount: o.tax_amount,
      total: o.total,
      items: itemsByOrder.get(o.id) ?? [],
    }
  })

  return {
    sessionId: session.id,
    hasSession: true,
    paymentPending: session.payment_pending === 1,
    checkoutPromoCode: session.checkout_promo_code,
    checkoutDiscountAmount: session.checkout_discount_amount,
    cartItems,
    rounds,
    unpaidTotal,
  }
}

export type MatchedModifierRow = {
  id: string
  price_delta: number
  modifier_group_id: string
  max_selections: number
}

/**
 * Pure in-process validation and server-side pricing for a Draft Cart addition.
 */
export function computeValidatedCartUnitPrice(params: {
  basePrice: number
  sizeDelta: number
  requestedModifierIds: readonly string[]
  matchedModifiers: readonly MatchedModifierRow[]
}): number {
  if (params.matchedModifiers.length !== params.requestedModifierIds.length) {
    throw new D1TableSessionError(
      "invalid_modifier_for_menu_item",
      "invalid_modifier_for_menu_item",
      400
    )
  }

  let modifierDelta = 0
  const countByGroup = new Map<string, { count: number; max: number }>()
  for (const m of params.matchedModifiers) {
    modifierDelta += m.price_delta
    const entry = countByGroup.get(m.modifier_group_id) ?? { count: 0, max: m.max_selections }
    entry.count += 1
    if (entry.count > entry.max) {
      throw new D1TableSessionError(
        "too_many_modifiers_for_group",
        "too_many_modifiers_for_group",
        400
      )
    }
    countByGroup.set(m.modifier_group_id, entry)
  }

  return params.basePrice + params.sizeDelta + modifierDelta
}

export async function addD1CartItem(
  db: D1Database,
  qrToken: string,
  input: AddCartItemInput
): Promise<string> {
  const quantity = input.quantity ?? 1
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_ITEM_QUANTITY) {
    throw new D1TableSessionError("invalid_quantity", "invalid_quantity", 400)
  }

  const rawModifiers = input.modifierIds ?? []
  const sortedModifiers = [...rawModifiers].sort()
  if (new Set(sortedModifiers).size !== sortedModifiers.length) {
    throw new D1TableSessionError("duplicate_modifier", "duplicate_modifier", 400)
  }

  const sizeId = input.sizeId ?? null

  // Batch all independent pre-write lookups into ONE D1 round-trip.
  const preReadStatements: D1PreparedStatement[] = []
  const enqueueRead = (stmt: D1PreparedStatement): number => preReadStatements.push(stmt) - 1

  const tableSlot = enqueueRead(
    db
      .prepare(
        `SELECT t.id, t.status, ts.id AS active_session_id, ts.payment_pending
         FROM tables t
         LEFT JOIN table_sessions ts ON ts.table_id = t.id AND ts.status = 'active'
         WHERE t.qr_code_token = ?
         LIMIT 1`
      )
      .bind(qrToken.trim())
  )
  const itemSlot = enqueueRead(
    db
      .prepare("SELECT id, base_price, is_available FROM menu_items WHERE id = ?")
      .bind(input.menuItemId)
  )
  const sizeSlot = sizeId
    ? enqueueRead(
        db
          .prepare("SELECT id, price_delta FROM menu_item_sizes WHERE id = ? AND menu_item_id = ?")
          .bind(sizeId, input.menuItemId)
      )
    : undefined
  const modSlot =
    sortedModifiers.length > 0
      ? enqueueRead(
          db
            .prepare(
              `SELECT m.id, m.price_delta, m.modifier_group_id, mg.max_selections
               FROM modifiers m
               JOIN modifier_groups mg ON mg.id = m.modifier_group_id
               JOIN menu_item_modifier_groups mimg
                 ON mimg.modifier_group_id = mg.id AND mimg.menu_item_id = ?
               WHERE m.id IN (${sortedModifiers.map(() => "?").join(", ")})`
            )
            .bind(input.menuItemId, ...sortedModifiers)
        )
      : undefined

  const preReadResults = await db.batch(preReadStatements)
  const tableRow = (preReadResults[tableSlot]?.results?.[0] ?? null) as {
    id: string
    status: TableOccupancyStatus
    active_session_id: string | null
    payment_pending: number | null
  } | null

  if (!tableRow) {
    throw new D1TableSessionError("table_not_found", "table_not_found", 404)
  }
  // Binary table occupancy: legacy `cleaning` status is treated as `available`
  // so settled tables are never permanently locked for the next guest.

  const menuItem = (preReadResults[itemSlot]?.results?.[0] ?? null) as {
    id: string
    base_price: number
    is_available: number
  } | null
  if (!menuItem || menuItem.is_available !== 1) {
    throw new D1TableSessionError("menu_item_unavailable", "menu_item_unavailable", 400)
  }

  let sizeDelta = 0
  if (sizeSlot !== undefined) {
    const size = (preReadResults[sizeSlot]?.results?.[0] ?? null) as {
      id: string
      price_delta: number
    } | null
    if (!size) {
      throw new D1TableSessionError("invalid_size", "invalid_size", 400)
    }
    sizeDelta = size.price_delta
  }

  const matchedModifiers =
    modSlot !== undefined
      ? ((preReadResults[modSlot]?.results ?? []) as MatchedModifierRow[])
      : []

  const unitPrice = computeValidatedCartUnitPrice({
    basePrice: menuItem.base_price,
    sizeDelta,
    requestedModifierIds: sortedModifiers,
    matchedModifiers,
  })
  const normalizedNote = input.note?.trim() ? input.note.trim().slice(0, 300) : null
  const modifierIdsJson = JSON.stringify(sortedModifiers)

  if (tableRow.payment_pending === 1) {
    throw new D1TableSessionError("payment_in_progress", "payment_in_progress", 409)
  }

  let sessionId = tableRow.active_session_id
  if (!sessionId) {
    const newSessionId = crypto.randomUUID()
    const createdBatch = await db.batch([
      db
        .prepare("INSERT OR IGNORE INTO table_sessions (id, table_id, status) VALUES (?, ?, 'active')")
        .bind(newSessionId, tableRow.id),
      db
        .prepare(
          "UPDATE tables SET status = 'occupied', cleaning_notified_at = NULL WHERE id = ? AND status IN ('available', 'cleaning')"
        )
        .bind(tableRow.id),
      db
        .prepare("SELECT id, payment_pending FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
        .bind(tableRow.id),
    ])
    const createdSession = (createdBatch[2]?.results?.[0] ?? null) as {
      id: string
      payment_pending: number
    } | null
    if (!createdSession) {
      throw new D1TableSessionError("no_active_session", "Failed to initialize table session", 500)
    }
    if (createdSession.payment_pending === 1) {
      throw new D1TableSessionError("payment_in_progress", "payment_in_progress", 409)
    }
    sessionId = createdSession.id
  }

  // Batch matching-line lookup and session line count in ONE D1 round-trip.
  const cartStateResults = await db.batch([
    db
      .prepare(
        `SELECT id, quantity, version
         FROM table_cart_items
         WHERE table_session_id = ?
           AND menu_item_id = ?
           AND COALESCE(size_id, '') = COALESCE(?, '')
           AND modifier_ids_json = ?
           AND COALESCE(note, '') = COALESCE(?, '')
         LIMIT 1`
      )
      .bind(sessionId, menuItem.id, sizeId, modifierIdsJson, normalizedNote),
    db
      .prepare("SELECT COUNT(*) AS cnt FROM table_cart_items WHERE table_session_id = ?")
      .bind(sessionId),
  ])

  const existingLine = (cartStateResults[0]?.results?.[0] ?? null) as {
    id: string
    quantity: number
    version: number
  } | null

  if (existingLine) {
    if (existingLine.quantity + quantity > MAX_ITEM_QUANTITY) {
      throw new D1TableSessionError("invalid_quantity", "invalid_quantity", 400)
    }
    await db
      .prepare(
        `UPDATE table_cart_items
         SET quantity = quantity + ?,
             unit_price = ?,
             version = version + 1,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      )
      .bind(quantity, unitPrice, existingLine.id)
      .run()
    return existingLine.id
  }

  const countRow = (cartStateResults[1]?.results?.[0] ?? null) as { cnt: number } | null
  if ((countRow?.cnt ?? 0) >= MAX_CART_LINES_PER_SESSION) {
    throw new D1TableSessionError("cart_limit_reached", "cart_limit_reached", 400)
  }

  const cartItemId = crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO table_cart_items
         (id, table_session_id, menu_item_id, size_id, modifier_ids_json, note, unit_price, quantity, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .bind(
      cartItemId,
      sessionId,
      menuItem.id,
      sizeId,
      modifierIdsJson,
      normalizedNote,
      unitPrice,
      quantity
    )
    .run()

  return cartItemId
}

export async function updateD1CartItemQuantityDelta(
  db: D1Database,
  qrToken: string,
  cartItemId: string,
  delta: number,
  expectedVersion?: number | null
): Promise<{ deleted?: boolean; quantity?: number; version: number }> {
  if (!Number.isInteger(delta) || delta === 0) {
    throw new D1TableSessionError("invalid_delta", "invalid_delta", 400)
  }

  const item = await db
    .prepare(
      `SELECT ci.id, ci.quantity, ci.version, ts.payment_pending
       FROM table_cart_items ci
       JOIN table_sessions ts ON ts.id = ci.table_session_id
       JOIN tables t ON t.id = ts.table_id
       WHERE ci.id = ? AND t.qr_code_token = ? AND ts.status = 'active'`
    )
    .bind(cartItemId, qrToken.trim())
    .first<{ id: string; quantity: number; version: number; payment_pending: number }>()

  if (!item) {
    await resolveTableByToken(db, qrToken)
    throw new D1TableSessionError("cart_item_not_found", "cart_item_not_found", 404)
  }
  if (item.payment_pending === 1) {
    throw new D1TableSessionError("payment_in_progress", "payment_in_progress", 409)
  }
  if (expectedVersion !== undefined && expectedVersion !== null && item.version !== expectedVersion) {
    throw new D1TableSessionError("stale_cart_item", "stale_cart_item", 409)
  }

  const nextQuantity = item.quantity + delta
  const nextVersion = item.version + 1

  if (nextQuantity > MAX_ITEM_QUANTITY) {
    throw new D1TableSessionError("invalid_quantity", "invalid_quantity", 400)
  }

  if (nextQuantity <= 0) {
    const res = await db
      .prepare("DELETE FROM table_cart_items WHERE id = ? AND version = ?")
      .bind(item.id, item.version)
      .run()
    if ((res.meta?.changes ?? 1) === 0) {
      throw new D1TableSessionError("stale_cart_item", "stale_cart_item", 409)
    }
    return { deleted: true, version: nextVersion }
  }

  const res = await db
    .prepare(
      `UPDATE table_cart_items
       SET quantity = ?,
           version = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND version = ?`
    )
    .bind(nextQuantity, nextVersion, item.id, item.version)
    .run()

  if ((res.meta?.changes ?? 1) === 0) {
    throw new D1TableSessionError("stale_cart_item", "stale_cart_item", 409)
  }

  return { quantity: nextQuantity, version: nextVersion }
}

export async function removeD1CartItem(
  db: D1Database,
  qrToken: string,
  cartItemId: string
): Promise<void> {
  const item = await db
    .prepare(
      `SELECT ci.id, ts.payment_pending
       FROM table_cart_items ci
       JOIN table_sessions ts ON ts.id = ci.table_session_id
       JOIN tables t ON t.id = ts.table_id
       WHERE ci.id = ? AND t.qr_code_token = ? AND ts.status = 'active'`
    )
    .bind(cartItemId, qrToken.trim())
    .first<{ id: string; payment_pending: number }>()

  if (!item) {
    await resolveTableByToken(db, qrToken)
    throw new D1TableSessionError("cart_item_not_found", "cart_item_not_found", 404)
  }
  if (item.payment_pending === 1) {
    throw new D1TableSessionError("payment_in_progress", "payment_in_progress", 409)
  }

  await db.prepare("DELETE FROM table_cart_items WHERE id = ?").bind(item.id).run()
}

export async function placeD1TableRound(
  db: D1Database,
  qrToken: string,
  submissionId?: string | null
): Promise<PlaceTableRoundResult> {
  const table = await resolveTableByToken(db, qrToken)
  const session = await db
    .prepare("SELECT id, payment_pending FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
    .bind(table.id)
    .first<{ id: string; payment_pending: number }>()

  if (!session) {
    throw new D1TableSessionError("no_active_session", "no_active_session", 404)
  }
  if (session.payment_pending === 1) {
    throw new D1TableSessionError("payment_in_progress", "payment_in_progress", 409)
  }

  // Idempotent replay check.
  if (submissionId) {
    const prior = await db
      .prepare("SELECT order_id, total FROM table_round_submissions WHERE submission_id = ?")
      .bind(submissionId)
      .first<{ order_id: string; total: number }>()
    if (prior) {
      return { orderId: prior.order_id, total: prior.total }
    }
  }

  // Atomically claim and clear the draft cart in one SQLite statement so two
  // concurrent devices clicking "Place Order" with distinct submissionIds
  // cannot both materialize duplicate orders from the same cart items.
  const cartRes = await db
    .prepare(
      `DELETE FROM table_cart_items
       WHERE table_session_id = ?
       RETURNING id, menu_item_id, size_id, modifier_ids_json, note, unit_price, quantity, version, updated_at`
    )
    .bind(session.id)
    .all<{
      id: string
      menu_item_id: string
      size_id: string | null
      modifier_ids_json: string
      note: string | null
      unit_price: number
      quantity: number
      version: number
      updated_at: string
    }>()

  const cartRows = (cartRes.results ?? []).sort((a, b) =>
    a.updated_at.localeCompare(b.updated_at)
  )
  if (cartRows.length === 0) {
    throw new D1TableSessionError("empty_cart", "empty_cart", 400)
  }

  async function restoreClaimedCartRows(): Promise<void> {
    try {
      await db.batch(
        cartRows.map((row) =>
          db
            .prepare(
              `INSERT OR IGNORE INTO table_cart_items
                 (id, table_session_id, menu_item_id, size_id, modifier_ids_json, note, unit_price, quantity, version, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              row.id,
              session!.id,
              row.menu_item_id,
              row.size_id,
              row.modifier_ids_json,
              row.note,
              row.unit_price,
              row.quantity,
              row.version,
              row.updated_at
            )
        )
      )
    } catch {
      // Best-effort rollback if order persistence fails.
    }
  }

  try {
    // Lookup modifier prices for accurate order_item_modifiers snapshots.
    const allModIds = Array.from(
      new Set(cartRows.flatMap((row) => parseModifierIdsJson(row.modifier_ids_json)))
    )
    const modPriceMap = new Map<string, number>()
    if (allModIds.length > 0) {
      const CHUNK_SIZE = 80
      for (let i = 0; i < allModIds.length; i += CHUNK_SIZE) {
        const chunk = allModIds.slice(i, i + CHUNK_SIZE)
        const placeholders = chunk.map(() => "?").join(", ")
        const mods = await db
          .prepare(`SELECT id, price_delta FROM modifiers WHERE id IN (${placeholders})`)
          .bind(...chunk)
          .all<{ id: string; price_delta: number }>()
        for (const m of mods.results ?? []) {
          modPriceMap.set(m.id, m.price_delta)
        }
      }
    }

    let subtotal = 0
    for (const row of cartRows) {
      subtotal += row.unit_price * row.quantity
    }
    const total = subtotal
    const orderId = crypto.randomUUID()

    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO orders
             (id, order_type, table_id, table_session_id, status, payment_method, payment_status,
              subtotal, discount_amount, tax_amount, total, submission_id)
           VALUES (?, 'dine_in', ?, ?, 'paid', NULL, 'pending', ?, 0, 0, ?, ?)`
        )
        .bind(orderId, table.id, session.id, subtotal, total, submissionId ?? null),
    ]

    for (const row of cartRows) {
      const orderItemId = crypto.randomUUID()
      const lineSubtotal = row.unit_price * row.quantity
      statements.push(
        db
          .prepare(
            `INSERT INTO order_items
               (id, order_id, menu_item_id, size_id, quantity, unit_price, subtotal, note, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'preparing')`
          )
          .bind(
            orderItemId,
            orderId,
            row.menu_item_id,
            row.size_id,
            row.quantity,
            row.unit_price,
            lineSubtotal,
            row.note
          )
      )
      for (const modId of parseModifierIdsJson(row.modifier_ids_json)) {
        statements.push(
          db
            .prepare(
              "INSERT INTO order_item_modifiers (order_item_id, modifier_id, price_delta) VALUES (?, ?, ?)"
            )
            .bind(orderItemId, modId, modPriceMap.get(modId) ?? 0)
        )
      }
    }

    if (submissionId) {
      statements.push(
        db
          .prepare(
            "INSERT INTO table_round_submissions (submission_id, table_session_id, order_id, total) VALUES (?, ?, ?, ?)"
          )
          .bind(submissionId, session.id, orderId, total)
      )
    }

    await db.batch(statements)
    return { orderId, total }
  } catch (err) {
    await restoreClaimedCartRows()
    throw err
  }
}

export async function abandonD1TableSession(db: D1Database, qrToken: string): Promise<boolean> {
  const table = await resolveTableByToken(db, qrToken)
  const session = await db
    .prepare("SELECT id FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
    .bind(table.id)
    .first<{ id: string }>()

  if (!session) return false

  // Only an open Round blocks leaving; a session left holding just cancelled Rounds (guest
  // cancelled, then emptied the Draft Cart) must still be abandonable or the Table stays occupied.
  const existingOrder = await db
    .prepare(
      "SELECT id FROM orders WHERE table_session_id = ? AND status NOT IN ('completed', 'cancelled') LIMIT 1"
    )
    .bind(session.id)
    .first<{ id: string }>()
  if (existingOrder) return false

  await db.batch([
    db.prepare("DELETE FROM table_cart_items WHERE table_session_id = ?").bind(session.id),
    db
      .prepare(
        "UPDATE table_sessions SET status = 'abandoned', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
      )
      .bind(session.id),
    db
      .prepare("UPDATE tables SET status = 'available' WHERE id = ? AND status = 'occupied'")
      .bind(table.id),
  ])

  return true
}

export async function checkoutD1TableSessionCash(
  db: D1Database,
  qrToken: string
): Promise<{ tableSessionId: string; orderIds: string[]; chargeTotal: number }> {
  const table = await resolveTableByToken(db, qrToken)
  const session = await db
    .prepare("SELECT id, payment_pending FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
    .bind(table.id)
    .first<{ id: string; payment_pending: number }>()

  if (!session) {
    throw new D1TableSessionError("no_active_session", "no_active_session", 404)
  }

  const unpaidRes = await db
    .prepare(
      "SELECT id, total FROM orders WHERE table_session_id = ? AND payment_status = 'pending' AND status <> 'cancelled'"
    )
    .bind(session.id)
    .all<{ id: string; total: number }>()

  const unpaid = unpaidRes.results ?? []
  if (unpaid.length === 0) {
    throw new D1TableSessionError("nothing_to_pay", "nothing_to_pay", 400)
  }

  const chargeTotal = unpaid.reduce((sum, row) => sum + row.total, 0)

  await db.batch([
    db
      .prepare(
        `UPDATE orders
         SET payment_method = 'cash',
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE table_session_id = ? AND payment_status = 'pending' AND status <> 'cancelled'`
      )
      .bind(session.id),
    db
      .prepare(
        `UPDATE table_sessions
         SET payment_pending = 0,
             checkout_promo_code = NULL,
             checkout_discount_amount = 0
         WHERE id = ?`
      )
      .bind(session.id),
  ])

  return {
    tableSessionId: session.id,
    orderIds: unpaid.map((o) => o.id),
    chargeTotal,
  }
}

const GUEST_SELF_CANCEL_ACTOR = "Khách tại bàn"
const GUEST_SELF_CANCEL_REASON = "Khách tự hủy trước khi quầy xác nhận"

/**
 * Allows a guest to cancel an entire round ONLY while it is still unconfirmed
 * at the counter (`orders.status = 'paid'` & `payment_status = 'pending'`).
 * Atomically fails with `409 order_already_in_preparation` if staff already
 * clicked "Confirm order" (`preparing`) or progressed the ticket.
 */
export async function cancelD1GuestRound(
  db: D1Database,
  qrToken: string,
  orderId: string
): Promise<{ orderId: string; cancelledRound: true; remainingTotal: 0 }> {
  const cleanOrderId = orderId.trim()
  if (!cleanOrderId) {
    throw new D1TableSessionError("order_not_found", "order_not_found", 404)
  }

  const table = await resolveTableByToken(db, qrToken)
  const session = await db
    .prepare("SELECT id FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
    .bind(table.id)
    .first<{ id: string }>()
  if (!session) {
    throw new D1TableSessionError("no_active_session", "no_active_session", 404)
  }

  const order = await db
    .prepare(
      `SELECT id, status, payment_status, total
       FROM orders
       WHERE id = ? AND table_session_id = ?`
    )
    .bind(cleanOrderId, session.id)
    .first<{ id: string; status: string; payment_status: string; total: number }>()

  if (!order) {
    throw new D1TableSessionError("order_not_found", "order_not_found", 404)
  }
  if (order.status === "cancelled") {
    throw new D1TableSessionError("already_cancelled", "already_cancelled", 409)
  }
  if (order.status !== "paid" || order.payment_status !== "pending") {
    throw new D1TableSessionError("order_already_in_preparation", "order_already_in_preparation", 409)
  }

  const updated = await db
    .prepare(
      `UPDATE orders
       SET status = 'cancelled',
           payment_status = 'failed',
           cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           cancelled_by = NULL,
           cancelled_by_name = ?,
           cancel_reason = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?
         AND table_session_id = ?
         AND status = 'paid'
         AND payment_status = 'pending'
       RETURNING id`
    )
    .bind(GUEST_SELF_CANCEL_ACTOR, GUEST_SELF_CANCEL_REASON, cleanOrderId, session.id)
    .first<{ id: string }>()

  if (!updated) {
    throw new D1TableSessionError("order_already_in_preparation", "order_already_in_preparation", 409)
  }

  await db
    .prepare(
      `INSERT INTO order_audit_logs
         (id, order_id, table_id, action, actor_user_id, actor_name, actor_role,
          expected_amount, reason, metadata_json)
       VALUES (?, ?, ?, 'order_cancelled', NULL, ?, 'guest', ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      order.id,
      table.id,
      GUEST_SELF_CANCEL_ACTOR,
      order.total,
      GUEST_SELF_CANCEL_REASON,
      JSON.stringify({ scope: "guest_round" })
    )
    .run()

  return { orderId: order.id, cancelledRound: true, remainingTotal: 0 }
}

/**
 * Allows a guest to remove a single item from an unconfirmed round
 * (`orders.status = 'paid'` & `payment_status = 'pending'`).
 * If removing the last remaining item in the round, delegates to `cancelD1GuestRound`.
 * Otherwise atomically deletes the item and recalculates `orders.subtotal` / `orders.total`.
 */
export async function cancelD1GuestOrderItem(
  db: D1Database,
  qrToken: string,
  orderId: string,
  orderItemId: string
): Promise<{ orderId: string; cancelledRound: boolean; remainingTotal: number }> {
  const cleanOrderId = orderId.trim()
  const cleanItemId = orderItemId.trim()
  if (!cleanOrderId || !cleanItemId) {
    throw new D1TableSessionError("order_item_not_found", "order_item_not_found", 404)
  }

  const table = await resolveTableByToken(db, qrToken)
  const session = await db
    .prepare("SELECT id FROM table_sessions WHERE table_id = ? AND status = 'active' LIMIT 1")
    .bind(table.id)
    .first<{ id: string }>()
  if (!session) {
    throw new D1TableSessionError("no_active_session", "no_active_session", 404)
  }

  const order = await db
    .prepare(
      `SELECT id, status, payment_status, discount_amount, tax_amount
       FROM orders
       WHERE id = ? AND table_session_id = ?`
    )
    .bind(cleanOrderId, session.id)
    .first<{
      id: string
      status: string
      payment_status: string
      discount_amount: number
      tax_amount: number
    }>()

  if (!order) {
    throw new D1TableSessionError("order_not_found", "order_not_found", 404)
  }
  if (order.status === "cancelled") {
    throw new D1TableSessionError("already_cancelled", "already_cancelled", 409)
  }
  if (order.status !== "paid" || order.payment_status !== "pending") {
    throw new D1TableSessionError("order_already_in_preparation", "order_already_in_preparation", 409)
  }

  const itemsRes = await db
    .prepare("SELECT id, subtotal FROM order_items WHERE order_id = ?")
    .bind(cleanOrderId)
    .all<{ id: string; subtotal: number }>()
  const items = itemsRes.results ?? []
  const target = items.find((i) => i.id === cleanItemId)
  if (!target) {
    throw new D1TableSessionError("order_item_not_found", "order_item_not_found", 404)
  }

  if (items.length <= 1) {
    return cancelD1GuestRound(db, qrToken, cleanOrderId)
  }

  const remainingSubtotal = items
    .filter((i) => i.id !== cleanItemId)
    .reduce((sum, i) => sum + i.subtotal, 0)
  const remainingTotal = Math.max(0, remainingSubtotal - order.discount_amount + order.tax_amount)

  const batchRes = await db.batch([
    db
      .prepare(
        `DELETE FROM order_items
         WHERE id = ?
           AND order_id = ?
           AND EXISTS (
             SELECT 1 FROM orders
             WHERE id = ?
               AND table_session_id = ?
               AND status = 'paid'
               AND payment_status = 'pending'
           )`
      )
      .bind(cleanItemId, cleanOrderId, cleanOrderId, session.id),
    db
      .prepare(
        `UPDATE orders
         SET subtotal = ?,
             total = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?
           AND table_session_id = ?
           AND status = 'paid'
           AND payment_status = 'pending'`
      )
      .bind(remainingSubtotal, remainingTotal, cleanOrderId, session.id),
  ])

  const deletedChanges = batchRes[0]?.meta?.changes ?? 0
  const updatedChanges = batchRes[1]?.meta?.changes ?? 0
  if (deletedChanges === 0 || updatedChanges === 0) {
    throw new D1TableSessionError("order_already_in_preparation", "order_already_in_preparation", 409)
  }

  return { orderId: cleanOrderId, cancelledRound: false, remainingTotal }
}
