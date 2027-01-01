import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { NOTHING_TO_RECALL_ERROR } from "@/lib/supabase/order-kds"
import { createD1StaffMember } from "./auth"
import { createRealSqliteD1 } from "./d1-test-harness"
import { createD1MenuItem, createD1ModifierGroup, setD1ItemModifierGroups, setD1ItemSizes } from "./menu-d1"
import {
  advanceD1OrderItemStatus,
  cancelD1Order,
  confirmD1KitchenOrder,
  createD1Table,
  getD1CancelledOrders,
  getD1KitchenOrders,
  getD1PaidOrders,
  getD1TablesWithQrTokens,
  markD1OrderItemsServed,
  recallD1LastCompletedOrder,
  regenerateD1TableQrToken,
  settleD1Rounds,
  settleD1Table,
  updateD1Table,
} from "./kds-tables-d1"
import { addD1CartItem, getD1TableByQrToken, getD1TableSession, placeD1TableRound } from "./table-session-d1"

// Seam: exported KDS / Table Settlement / Table CRUD functions against real SQLite + D1 migrations + triggers.

let db: D1Database
let close: () => void
let tableA: { id: string; token: string }
let tableB: { id: string; token: string }
let coffeeId: string // 30,000 with size "L" (+5,000) and an "Oat" modifier (+7,000)
let sizeL: string
let oat: string
let staff: { id: string; name: string }
let manager: { id: string; name: string }

const item = {
  categoryIds: [] as string[],
  descriptionVi: "",
  descriptionEn: "",
  icon: "coffee" as const,
  isPopular: false,
  imageUrl: null,
  isAvailable: true,
}

async function round(token: string, quantity = 1, note?: string) {
  await addD1CartItem(db, token, { menuItemId: coffeeId, modifierIds: [], quantity, note })
  return placeD1TableRound(db, token)
}

const kdsIds = async () => (await getD1KitchenOrders(db)).map((o) => o.id)
const statusOf = async (tableId: string) => (await getD1TablesWithQrTokens(db)).find((t) => t.id === tableId)!.status
const wideRange = () => ({
  from: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  to: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
})
const cancelBy = (who: { id: string; name: string }, actorRole: string, reason = "Khách đổi ý") => ({
  actorUserId: who.id,
  actorName: who.name,
  actorRole,
  reason,
})

beforeEach(async () => {
  const h = createRealSqliteD1()
  db = h.db
  close = h.close
  const a = await createD1Table(db, { number: "A1", locationVi: "Trong", locationEn: "Inside" })
  const b = await createD1Table(db, { number: "B1", locationVi: "", locationEn: "" })
  tableA = { id: a.id, token: a.qrToken! }
  tableB = { id: b.id, token: b.qrToken! }
  const coffee = await createD1MenuItem(db, {
    ...item,
    nameVi: "Cà phê thử",
    nameEn: "Test Coffee",
    basePrice: 30000,
    hasSizeOptions: true,
  })
  coffeeId = coffee.id
  await setD1ItemSizes(db, coffeeId, [{ name: "L", priceDelta: 5000 }])
  sizeL = (await db.prepare("SELECT id FROM menu_item_sizes WHERE menu_item_id = ?").bind(coffeeId).first<{ id: string }>())!.id
  const milk = await createD1ModifierGroup(db, {
    nameVi: "Sữa",
    nameEn: "Milk",
    options: [{ nameVi: "Yến mạch", nameEn: "Oat", priceDelta: 7000 }],
  })
  oat = milk.options[0]!.id
  await setD1ItemModifierGroups(db, coffeeId, [milk.id])
  const s = await createD1StaffMember(db, { fullName: "Lan", email: "lan@test.vn", role: "staff" })
  const m = await createD1StaffMember(db, { fullName: "Minh", email: "minh@test.vn", role: "manager" })
  staff = { id: s.userId, name: "Lan" }
  manager = { id: m.userId, name: "Minh" }
})

afterEach(() => close())

describe("KDS Ticket queue", () => {
  it("shows a new Round as a 'paid' (new) KDS Ticket with table, size and modifier names", async () => {
    await addD1CartItem(db, tableA.token, { menuItemId: coffeeId, sizeId: sizeL, modifierIds: [oat], note: "ít đá" })
    const r = await placeD1TableRound(db, tableA.token)
    const [ticket] = await getD1KitchenOrders(db)
    expect(ticket).toMatchObject({
      id: r.orderId,
      table: "A1",
      tableId: tableA.id,
      status: "paid",
      paymentStatus: "pending",
      total: 42000,
    })
    expect(ticket!.items).toEqual([
      expect.objectContaining({
        nameEn: "Test Coffee",
        sizeName: "L",
        note: "ít đá",
        status: "preparing",
        unitPrice: 42000,
        modifierNames: [{ nameVi: "Yến mạch", nameEn: "Oat" }],
      }),
    ])
  })

  it("lists KDS Tickets oldest first", async () => {
    const r1 = await round(tableA.token)
    await new Promise((r) => setTimeout(r, 5)) // created_at has ms precision
    const r2 = await round(tableB.token)
    expect(await kdsIds()).toEqual([r1.orderId, r2.orderId])
  })

  it("confirms a new ticket into 'preparing' once, without regressing a later status", async () => {
    const r = await round(tableA.token)
    await confirmD1KitchenOrder(db, r.orderId)
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("preparing")

    const [line] = (await getD1KitchenOrders(db))[0]!.items
    await advanceD1OrderItemStatus(db, line!.id, "ready")
    await confirmD1KitchenOrder(db, r.orderId)
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("ready")
    await expect(confirmD1KitchenOrder(db, "  ")).rejects.toMatchObject({ code: "invalid_order_id", status: 400 })
  })

  it("derives the ticket status from its items: any preparing -> preparing, all ready -> ready, all served -> served", async () => {
    await addD1CartItem(db, tableA.token, { menuItemId: coffeeId, modifierIds: [] })
    await addD1CartItem(db, tableA.token, { menuItemId: coffeeId, modifierIds: [], note: "2" })
    await placeD1TableRound(db, tableA.token)
    const [first, second] = (await getD1KitchenOrders(db))[0]!.items

    await advanceD1OrderItemStatus(db, first!.id, "ready")
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("preparing")
    await advanceD1OrderItemStatus(db, second!.id, "ready")
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("ready")
    await advanceD1OrderItemStatus(db, first!.id, "served")
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("ready")
    await advanceD1OrderItemStatus(db, second!.id, "served")
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("served")
    // Undo a step.
    await advanceD1OrderItemStatus(db, second!.id, "ready")
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("ready")
  })

  it("rejects skipping a step, an unknown item, and changes to a closed ticket", async () => {
    const r = await round(tableA.token)
    const [line] = (await getD1KitchenOrders(db))[0]!.items
    await expect(advanceD1OrderItemStatus(db, line!.id, "served")).rejects.toMatchObject({
      code: "invalid_transition",
      status: 409,
    })
    await expect(advanceD1OrderItemStatus(db, "ghost", "ready")).rejects.toMatchObject({ code: "item_not_found", status: 404 })
    await cancelD1Order(db, r.orderId, cancelBy(staff, "staff"))
    await expect(advanceD1OrderItemStatus(db, line!.id, "ready")).rejects.toMatchObject({ code: "invalid_transition" })
  })

  it("rejects an unknown item status", async () => {
    await expect(advanceD1OrderItemStatus(db, "x", "cooking" as never)).rejects.toMatchObject({
      code: "invalid_status",
      status: 400,
    })
  })

  it("keeps a served but unpaid ticket on the KDS", async () => {
    const r = await round(tableA.token)
    await markD1OrderItemsServed(db, [r.orderId])
    expect(await kdsIds()).toEqual([r.orderId])
    expect((await getD1KitchenOrders(db))[0]!.status).toBe("served")
  })

  it("serves every item of the given orders only, ignoring blank and duplicate ids", async () => {
    const r1 = await round(tableA.token)
    const r2 = await round(tableB.token)
    await markD1OrderItemsServed(db, [r1.orderId, r1.orderId, "", "  "])
    const tickets = await getD1KitchenOrders(db)
    expect(tickets.find((o) => o.id === r1.orderId)!.status).toBe("served")
    expect(tickets.find((o) => o.id === r2.orderId)!.status).toBe("paid")
    await expect(markD1OrderItemsServed(db, [])).resolves.toBeUndefined()
  })
})

describe("Table Settlement: settleD1Rounds (one or more Rounds of one Table)", () => {
  const by = (who: { id: string; name: string }, amountReceived?: number) => ({
    actor: { userId: who.id, name: who.name, role: "staff" },
    amountReceived,
  })

  it("validates method, ids and the amount received, and changes nothing on failure", async () => {
    const r = await round(tableA.token)
    await expect(settleD1Rounds(db, [r.orderId], { method: "bitcoin" as never })).rejects.toMatchObject({
      code: "invalid_payment_method",
    })
    await expect(settleD1Rounds(db, ["", "  "])).rejects.toMatchObject({ code: "invalid_order_id", status: 400 })
    await expect(settleD1Rounds(db, [r.orderId], { amountReceived: 29999 })).rejects.toMatchObject({
      code: "insufficient_amount_received",
    })
    await expect(settleD1Rounds(db, [r.orderId], { amountReceived: 30000.5 })).rejects.toMatchObject({
      code: "invalid_amount_received",
    })
    expect((await getD1KitchenOrders(db))[0]!.paymentStatus).toBe("pending")
  })

  it("pays one Round: records method, who confirmed and cash received; defaults to cash, exact total", async () => {
    const r = await round(tableA.token)
    expect(await settleD1Rounds(db, [r.orderId, r.orderId], { method: "qr", ...by({ id: staff.id, name: " Lan " }, 50000) })).toEqual({
      primaryOrderId: r.orderId,
      settledCount: 1,
    })
    const other = await round(tableB.token)
    await settleD1Rounds(db, [other.orderId])
    const { from, to } = wideRange()
    const paid = await getD1PaidOrders(db, from, to)
    expect(paid.find((o) => o.id === r.orderId)).toMatchObject({
      paymentMethod: "qr",
      paidBy: staff.id,
      paidByName: "Lan",
      amountReceived: 50000,
      total: 30000,
      paidAt: expect.any(Number),
    })
    expect(paid.find((o) => o.id === other.orderId)).toMatchObject({ paymentMethod: "cash", amountReceived: 30000 })
  })

  it("never pays twice and skips cancelled or unknown ids", async () => {
    const r = await round(tableA.token)
    const c = await round(tableB.token)
    await cancelD1Order(db, c.orderId, cancelBy(staff, "staff"))
    expect(await settleD1Rounds(db, [r.orderId])).toMatchObject({ settledCount: 1 })
    expect(await settleD1Rounds(db, [r.orderId, c.orderId, "ghost"])).toEqual({ primaryOrderId: null, settledCount: 0 })
  })

  it("merges several Rounds into the earliest: summed total, all items, one paid order", async () => {
    const r1 = await round(tableA.token)
    const r2 = await round(tableA.token, 2, "ít đường")
    expect(await settleD1Rounds(db, [r2.orderId, r1.orderId], { method: "qr", ...by(staff, 100000) })).toEqual({
      primaryOrderId: r1.orderId,
      settledCount: 2,
    })
    const { from, to } = wideRange()
    const paid = await getD1PaidOrders(db, from, to)
    expect(paid).toHaveLength(1)
    expect(paid[0]).toMatchObject({ id: r1.orderId, total: 90000, paymentMethod: "qr", amountReceived: 100000 })
    expect(paid[0]!.items.map((i) => i.quantity).sort()).toEqual([1, 2])
    expect((await getD1TableSession(db, tableA.token)).rounds.map((r) => r.id)).toEqual([r1.orderId])
  })

  it("rejects merging Rounds of different Tables and changes nothing", async () => {
    const a = await round(tableA.token)
    const b = await round(tableB.token)
    await expect(settleD1Rounds(db, [a.orderId, b.orderId])).rejects.toMatchObject({ code: "cross_table_merge" })
    expect((await getD1KitchenOrders(db)).every((o) => o.paymentStatus === "pending")).toBe(true)
  })

  it("a paid KDS Ticket stays until served; serving completes it, frees the Table and closes the session", async () => {
    const r = await round(tableA.token)
    await settleD1Rounds(db, [r.orderId])
    expect(await kdsIds()).toEqual([r.orderId])
    expect(await statusOf(tableA.id)).toBe("occupied")
    await markD1OrderItemsServed(db, [r.orderId])
    expect(await kdsIds()).toEqual([])
    expect(await statusOf(tableA.id)).toBe("available")
    expect((await getD1TableSession(db, tableA.token)).hasSession).toBe(false)
  })

  it("keeps the Table occupied while another Round on it is still open", async () => {
    const r1 = await round(tableA.token)
    await round(tableA.token, 2)
    await settleD1Rounds(db, [r1.orderId])
    await markD1OrderItemsServed(db, [r1.orderId])
    expect(await statusOf(tableA.id)).toBe("occupied")
  })

  it("merging Rounds that were all served completes the bill and clears them from the KDS", async () => {
    const r1 = await round(tableA.token)
    const r2 = await round(tableA.token)
    await markD1OrderItemsServed(db, [r1.orderId, r2.orderId])
    await settleD1Rounds(db, [r1.orderId, r2.orderId])
    expect(await getD1KitchenOrders(db)).toEqual([])
    expect(await statusOf(tableA.id)).toBe("available")
  })

  it("items still being prepared stay on the KDS after a merged payment", async () => {
    const served = await round(tableA.token)
    await markD1OrderItemsServed(db, [served.orderId])
    await round(tableA.token, 2) // still 'preparing'
    await settleD1Rounds(db, await kdsIds())
    const kds = await getD1KitchenOrders(db)
    expect(kds.map((o) => o.status)).toEqual(["preparing"])
    expect(kds.flatMap((o) => o.items).filter((i) => i.status === "preparing")).toHaveLength(1)
  })
})

describe("Table Settlement: settleD1Table (every unpaid Round of a Table)", () => {
  it("returns 0 when the Table owes nothing", async () => {
    expect(await settleD1Table(db, tableA.id)).toBe(0)
  })

  it("settles every unpaid, non-cancelled Round of that Table only, as one paid bill", async () => {
    await round(tableA.token)
    await round(tableA.token, 2)
    const dropped = await round(tableA.token, 3)
    await cancelD1Order(db, dropped.orderId, cancelBy(staff, "staff"))
    const other = await round(tableB.token)

    expect(await settleD1Table(db, tableA.id, { actor: { userId: staff.id, name: "Lan", role: "staff" }, amountReceived: 100000 })).toBe(2)
    const { from, to } = wideRange()
    const paid = await getD1PaidOrders(db, from, to)
    expect(paid).toHaveLength(1)
    expect(paid[0]).toMatchObject({ total: 90000, amountReceived: 100000, paidByName: "Lan", paymentMethod: "cash" })
    expect(paid.map((o) => o.id)).not.toContain(other.orderId)
  })

  it("checks the amount received against the whole Table total", async () => {
    await round(tableA.token)
    await round(tableA.token, 2)
    await expect(settleD1Table(db, tableA.id, { amountReceived: 89999 })).rejects.toMatchObject({
      code: "insufficient_amount_received",
    })
    expect(await settleD1Table(db, tableA.id, { amountReceived: 90000 })).toBe(2)
  })
})

describe("Order cancellation", () => {
  it.each(["", "ab", "   ab   ", "x".repeat(301)])("requires a 3-300 char reason (got %j)", async (reason) => {
    const r = await round(tableA.token)
    await expect(cancelD1Order(db, r.orderId, cancelBy(staff, "staff", reason))).rejects.toMatchObject({
      code: "cancel_reason_required",
      status: 400,
    })
  })

  it("rejects blank and unknown order ids", async () => {
    await expect(cancelD1Order(db, " ", cancelBy(staff, "staff"))).rejects.toMatchObject({ code: "invalid_order_id" })
    await expect(cancelD1Order(db, "ghost", cancelBy(staff, "staff"))).rejects.toMatchObject({
      code: "order_not_found",
      status: 404,
    })
  })

  it("cancels an open Round, removes it from the KDS, frees the Table and records it for audit", async () => {
    const r = await round(tableA.token)
    expect(await cancelD1Order(db, r.orderId, cancelBy(staff, "staff", "  Khách đổi ý  "))).toEqual({
      orderId: r.orderId,
      priorStatus: "paid",
    })
    expect(await kdsIds()).toEqual([])
    expect(await statusOf(tableA.id)).toBe("available")

    const { from, to } = wideRange()
    const [cancelled] = await getD1CancelledOrders(db, from, to)
    expect(cancelled).toMatchObject({ id: r.orderId, cancelledByName: "Lan", cancelReason: "Khách đổi ý" })
    expect(await getD1PaidOrders(db, from, to)).toEqual([])
    await expect(cancelD1Order(db, r.orderId, cancelBy(staff, "staff"))).rejects.toMatchObject({
      code: "already_cancelled",
      status: 409,
    })
  })

  it("never cancels a paid order", async () => {
    const r = await round(tableA.token)
    await settleD1Rounds(db, [r.orderId])
    await expect(cancelD1Order(db, r.orderId, cancelBy(manager, "manager"))).rejects.toMatchObject({
      code: "cannot_cancel_paid_order",
      status: 409,
    })
  })

  it("needs a manager or admin to cancel a served but unpaid order", async () => {
    const r = await round(tableA.token)
    await markD1OrderItemsServed(db, [r.orderId])
    await expect(cancelD1Order(db, r.orderId, cancelBy(staff, "staff"))).rejects.toMatchObject({
      code: "manager_required_for_served_cancel",
      status: 403,
    })
    expect(await cancelD1Order(db, r.orderId, cancelBy(manager, "manager"))).toMatchObject({ priorStatus: "served" })
  })

  it("keeps the Table occupied when another Round is still open", async () => {
    const r1 = await round(tableA.token)
    await round(tableA.token, 2)
    await cancelD1Order(db, r1.orderId, cancelBy(staff, "staff"))
    expect(await statusOf(tableA.id)).toBe("occupied")
  })
})

describe("Revenue report ranges", () => {
  it.each([
    ["not-a-date", new Date().toISOString(), "invalid_range"],
    ["2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z", "invalid_range"],
    ["2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z", "invalid_range"],
    ["2026-01-01T00:00:00Z", "2026-04-05T00:00:00Z", "range_too_large"],
  ])("rejects from=%s to=%s with %s", async (from, to, code) => {
    await expect(getD1PaidOrders(db, from, to)).rejects.toMatchObject({ code, status: 400 })
    await expect(getD1CancelledOrders(db, from, to)).rejects.toMatchObject({ code, status: 400 })
  })

  it("accepts exactly 93 days", async () => {
    await expect(getD1PaidOrders(db, "2026-01-01T00:00:00Z", "2026-04-04T00:00:00Z")).resolves.toEqual([])
  })

  it("only includes payments inside [from, to)", async () => {
    const r = await round(tableA.token)
    await settleD1Rounds(db, [r.orderId])
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const farFuture = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    expect(await getD1PaidOrders(db, future, farFuture)).toEqual([])
    const { from, to } = wideRange()
    expect((await getD1PaidOrders(db, from, to)).map((o) => o.id)).toEqual([r.orderId])
  })

  it("treats 'to' as exclusive and 'from' as inclusive", async () => {
    const r = await round(tableA.token)
    await settleD1Rounds(db, [r.orderId])
    const { from, to } = wideRange()
    const paidAt = new Date((await getD1PaidOrders(db, from, to))[0]!.paidAt!).toISOString()
    expect(await getD1PaidOrders(db, from, paidAt)).toEqual([])
    expect((await getD1PaidOrders(db, paidAt, to)).map((o) => o.id)).toEqual([r.orderId])
  })
})

describe("Recall last completed order", () => {
  it("reports nothing to recall when no order was completed", async () => {
    await expect(recallD1LastCompletedOrder(db)).rejects.toMatchObject({ code: NOTHING_TO_RECALL_ERROR, status: 404 })
  })

  it("recalls a just-completed dine-in Round back to 'ready' on the KDS", async () => {
    const r = await round(tableA.token)
    await settleD1Rounds(db, [r.orderId])
    await markD1OrderItemsServed(db, [r.orderId])
    await recallD1LastCompletedOrder(db)
    expect((await getD1KitchenOrders(db)).map((o) => [o.id, o.status])).toEqual([[r.orderId, "ready"]])
    // handing it over again completes it again
    await markD1OrderItemsServed(db, [r.orderId])
    expect(await getD1KitchenOrders(db)).toEqual([])
  })

  it("refuses to recall a dine-in Round once new guests opened a session at that Table (409), leaving it completed", async () => {
    const r = await round(tableA.token)
    await settleD1Rounds(db, [r.orderId])
    await markD1OrderItemsServed(db, [r.orderId])
    await addD1CartItem(db, tableA.token, { menuItemId: coffeeId, modifierIds: [] }) // next guests sit down
    await expect(recallD1LastCompletedOrder(db)).rejects.toMatchObject({ code: "recall_table_reoccupied", status: 409 })
    expect(await getD1KitchenOrders(db)).toEqual([])
    expect((await getD1TableSession(db, tableA.token)).cartItems).toHaveLength(1)
  })
})

describe("Table CRUD & QR rotation", () => {
  it("requires a table number and keeps numbers unique", async () => {
    await expect(createD1Table(db, { number: "  ", locationVi: "", locationEn: "" })).rejects.toMatchObject({
      code: "invalid_input",
    })
    await expect(createD1Table(db, { number: "A1", locationVi: "", locationEn: "" })).rejects.toThrow()
  })

  it("creates a Table with a fresh 32-hex QR token", async () => {
    const t = await createD1Table(db, { number: " C9 ", locationVi: "", locationEn: "" })
    expect(t).toMatchObject({ number: "C9", status: "available", scanCount: 0 })
    expect(t.qrToken).toMatch(/^[0-9a-f]{32}$/)
    expect(t.qrToken).not.toBe(tableA.token)
  })

  it("patches only the provided fields and rejects an empty number or unknown Table", async () => {
    const t = await updateD1Table(db, tableA.id, { locationEn: "Garden" })
    expect(t).toMatchObject({ number: "A1", locationVi: "Trong", locationEn: "Garden" })
    await expect(updateD1Table(db, tableA.id, { number: " " })).rejects.toMatchObject({ code: "invalid_input" })
    await expect(updateD1Table(db, "ghost", { number: "Z" })).rejects.toMatchObject({ code: "not_found", status: 404 })
  })

  it("rotating the QR token immediately invalidates the old printed code", async () => {
    const rotated = await regenerateD1TableQrToken(db, tableA.id)
    expect(rotated.qrToken).toMatch(/^[0-9a-f]{32}$/)
    expect(rotated.qrToken).not.toBe(tableA.token)
    expect(await getD1TableByQrToken(db, tableA.token)).toBeNull()
    expect((await getD1TableByQrToken(db, rotated.qrToken!))?.id).toBe(tableA.id)
    await expect(regenerateD1TableQrToken(db, "ghost")).rejects.toMatchObject({ code: "not_found" })
  })
})
