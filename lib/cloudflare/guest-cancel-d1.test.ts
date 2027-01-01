import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createRealSqliteD1 } from "./d1-test-harness"
import { createD1MenuItem } from "./menu-d1"
import {
  confirmD1KitchenOrder,
  createD1Table,
  getD1ActiveSessionTableIds,
  getD1CancelledOrders,
  getD1KitchenOrders,
  getD1TablesWithQrTokens,
} from "./kds-tables-d1"
import {
  abandonD1TableSession,
  addD1CartItem,
  cancelD1GuestOrderItem,
  cancelD1GuestRound,
  checkoutD1TableSessionCash,
  getD1TableSession,
  placeD1TableRound,
  removeD1CartItem,
} from "./table-session-d1"

// Seam: guest self-cancel of a Round / Round item before the counter confirms it
// (cancelD1GuestRound / cancelD1GuestOrderItem), observed through the Table Session,
// KDS queue, cancelled-orders report and checkout — real SQLite + real D1 migrations.

let db: D1Database
let close: () => void
let tokenA: string
let tokenB: string
let tableAId: string
let latteId: string // 40,000
let cookieId: string // 20,000

const baseItem = {
  categoryIds: [] as string[],
  descriptionVi: "",
  descriptionEn: "",
  icon: "coffee" as const,
  isPopular: false,
  imageUrl: null,
  isAvailable: true,
  hasSizeOptions: false,
}

beforeEach(async () => {
  ;({ db, close } = createRealSqliteD1())
  const a = await createD1Table(db, { number: "G-A", locationVi: "", locationEn: "" })
  const b = await createD1Table(db, { number: "G-B", locationVi: "", locationEn: "" })
  tokenA = a.qrToken!
  tokenB = b.qrToken!
  tableAId = a.id
  latteId = (await createD1MenuItem(db, { ...baseItem, nameVi: "Latte", nameEn: "Latte", basePrice: 40000 })).id
  cookieId = (await createD1MenuItem(db, { ...baseItem, nameVi: "Bánh", nameEn: "Cookie", basePrice: 20000 })).id
})
afterEach(() => close())

async function placeRound(token: string, menuItemIds: string[], submissionId?: string) {
  for (const id of menuItemIds) await addD1CartItem(db, token, { menuItemId: id, modifierIds: [] })
  return placeD1TableRound(db, token, submissionId ?? crypto.randomUUID())
}
const round = async (token: string, orderId: string) =>
  (await getD1TableSession(db, token)).rounds.find((r) => r.id === orderId)!
const kdsIds = async () => (await getD1KitchenOrders(db)).map((o) => o.id)
const wideRange = () => [new Date(Date.now() - 3_600_000).toISOString(), new Date(Date.now() + 3_600_000).toISOString()] as const

describe("guest cancels a whole Round", () => {
  it("cancels an unconfirmed Round: off the KDS, out of the bill, in the cancelled report as a guest", async () => {
    await placeRound(tokenA, [cookieId]) // a kept Round so the Table Session stays open
    const r = await placeRound(tokenA, [latteId, cookieId])
    expect(await kdsIds()).toContain(r.orderId)

    await expect(cancelD1GuestRound(db, tokenA, r.orderId)).resolves.toEqual({
      orderId: r.orderId,
      cancelledRound: true,
      remainingTotal: 0,
    })

    expect((await round(tokenA, r.orderId)).status).toBe("cancelled")
    expect((await getD1TableSession(db, tokenA)).unpaidTotal).toBe(20000)
    expect(await kdsIds()).not.toContain(r.orderId)
    const cancelled = await getD1CancelledOrders(db, ...wideRange())
    expect(cancelled).toEqual([
      expect.objectContaining({
        id: r.orderId,
        cancelledByName: "Khách tại bàn",
        cancelReason: "Khách tự hủy trước khi quầy xác nhận",
      }),
    ])
  })

  it("keeps the other Rounds of the Table billable", async () => {
    const keep = await placeRound(tokenA, [latteId])
    const drop = await placeRound(tokenA, [cookieId])
    await cancelD1GuestRound(db, tokenA, drop.orderId)
    expect((await getD1TableSession(db, tokenA)).unpaidTotal).toBe(40000)
    await expect(checkoutD1TableSessionCash(db, tokenA)).resolves.toMatchObject({
      orderIds: [keep.orderId],
      chargeTotal: 40000,
    })
  })

  it("frees the Table when the cancelled Round was the only one", async () => {
    const r = await placeRound(tokenA, [latteId])
    await cancelD1GuestRound(db, tokenA, r.orderId)
    expect((await getD1TablesWithQrTokens(db)).find((t) => t.id === tableAId)!.status).toBe("available")
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(tableAId)
  })

  it("refuses once the counter has confirmed it (order_already_in_preparation, 409) and leaves it on the KDS", async () => {
    const r = await placeRound(tokenA, [latteId])
    await confirmD1KitchenOrder(db, r.orderId)
    await expect(cancelD1GuestRound(db, tokenA, r.orderId)).rejects.toMatchObject({
      code: "order_already_in_preparation",
      status: 409,
    })
    expect(await kdsIds()).toContain(r.orderId)
    expect((await round(tokenA, r.orderId)).status).toBe("preparing")
  })

  it("stops the barista: confirming a Round the guest just cancelled is a 409 order_already_cancelled", async () => {
    const r = await placeRound(tokenA, [latteId])
    await cancelD1GuestRound(db, tokenA, r.orderId)
    await expect(confirmD1KitchenOrder(db, r.orderId)).rejects.toMatchObject({
      code: "order_already_cancelled",
      status: 409,
    })
  })

  it("rejects a second cancel as already_cancelled", async () => {
    const keep = await placeRound(tokenA, [cookieId]) // keeps the session open
    const r = await placeRound(tokenA, [latteId])
    await cancelD1GuestRound(db, tokenA, r.orderId)
    await expect(cancelD1GuestRound(db, tokenA, r.orderId)).rejects.toMatchObject({ code: "already_cancelled", status: 409 })
    expect((await round(tokenA, keep.orderId)).status).not.toBe("cancelled")
  })

  it("cannot cancel another Table's Round with this Table's QR token", async () => {
    const mine = await placeRound(tokenA, [latteId])
    const theirs = await placeRound(tokenB, [latteId])
    await expect(cancelD1GuestRound(db, tokenA, theirs.orderId)).rejects.toMatchObject({ code: "order_not_found", status: 404 })
    expect((await round(tokenB, theirs.orderId)).status).not.toBe("cancelled")
    expect((await round(tokenA, mine.orderId)).status).not.toBe("cancelled")
  })

  it("validates ids, token and session", async () => {
    await placeRound(tokenA, [latteId])
    await expect(cancelD1GuestRound(db, tokenA, "  ")).rejects.toMatchObject({ code: "order_not_found", status: 404 })
    await expect(cancelD1GuestRound(db, tokenA, "nope")).rejects.toMatchObject({ code: "order_not_found" })
    await expect(cancelD1GuestRound(db, "bad-token", "x")).rejects.toMatchObject({ code: "table_not_found" })
    await expect(cancelD1GuestRound(db, tokenB, "x")).rejects.toMatchObject({ code: "no_active_session", status: 404 })
  })

  it("cancelling the only Round keeps the guests' unsent Draft Cart, the Table Session and the Table occupied", async () => {
    const r = await placeRound(tokenA, [latteId])
    await addD1CartItem(db, tokenA, { menuItemId: cookieId, modifierIds: [], note: "vẫn đang chọn" })
    await cancelD1GuestRound(db, tokenA, r.orderId)
    const session = await getD1TableSession(db, tokenA)
    expect(session.hasSession).toBe(true)
    expect(session.cartItems).toEqual([expect.objectContaining({ note: "vẫn đang chọn" })])
    expect((await getD1TablesWithQrTokens(db)).find((t) => t.id === tableAId)!.status).toBe("occupied")
    // and the guests can go on to send it
    await expect(placeD1TableRound(db, tokenA, "after-cancel")).resolves.toMatchObject({ total: 20000 })
  })
})

describe("leaving after a cancel", () => {
  it("guests who cancelled their only Round and then emptied the Draft Cart can abandon, freeing the Table", async () => {
    const r = await placeRound(tokenA, [latteId])
    const line = await addD1CartItem(db, tokenA, { menuItemId: cookieId, modifierIds: [] })
    await cancelD1GuestRound(db, tokenA, r.orderId)
    await removeD1CartItem(db, tokenA, line)
    await expect(abandonD1TableSession(db, tokenA)).resolves.toBe(true)
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(tableAId)
    expect((await getD1TablesWithQrTokens(db)).find((t) => t.id === tableAId)!.status).toBe("available")
  })

  it("still refuses to abandon while a Round is open", async () => {
    await placeRound(tokenA, [latteId])
    await expect(abandonD1TableSession(db, tokenA)).resolves.toBe(false)
    expect(await getD1ActiveSessionTableIds(db)).toContain(tableAId)
  })
})

describe("guest cancels one Round item", () => {
  it("removes the item, recomputes the Round total and keeps the ticket on the KDS", async () => {
    const r = await placeRound(tokenA, [latteId, cookieId])
    expect(r.total).toBe(60000)
    const cookieLine = (await round(tokenA, r.orderId)).items.find((i) => i.nameEn === "Cookie")!

    await expect(cancelD1GuestOrderItem(db, tokenA, r.orderId, cookieLine.id!)).resolves.toEqual({
      orderId: r.orderId,
      cancelledRound: false,
      remainingTotal: 40000,
    })

    const after = await round(tokenA, r.orderId)
    expect(after.total).toBe(40000)
    expect(after.subtotal).toBe(40000)
    expect(after.items.map((i) => i.nameEn)).toEqual(["Latte"])
    expect((await getD1TableSession(db, tokenA)).unpaidTotal).toBe(40000)
    const ticket = (await getD1KitchenOrders(db)).find((o) => o.id === r.orderId)!
    expect(ticket.items.map((i) => i.nameEn)).toEqual(["Latte"])
    expect(ticket.total).toBe(40000)
    await expect(checkoutD1TableSessionCash(db, tokenA)).resolves.toMatchObject({ chargeTotal: 40000 })
  })

  it("cancelling the last item cancels the whole Round", async () => {
    const r = await placeRound(tokenA, [latteId, cookieId])
    const [first, second] = (await round(tokenA, r.orderId)).items
    await cancelD1GuestOrderItem(db, tokenA, r.orderId, first!.id!)
    await expect(cancelD1GuestOrderItem(db, tokenA, r.orderId, second!.id!)).resolves.toEqual({
      orderId: r.orderId,
      cancelledRound: true,
      remainingTotal: 0,
    })
    expect(await kdsIds()).not.toContain(r.orderId)
  })

  it("refuses after the counter confirmed the Round and leaves every item", async () => {
    const r = await placeRound(tokenA, [latteId, cookieId])
    await confirmD1KitchenOrder(db, r.orderId)
    const line = (await round(tokenA, r.orderId)).items[0]!
    await expect(cancelD1GuestOrderItem(db, tokenA, r.orderId, line.id!)).rejects.toMatchObject({
      code: "order_already_in_preparation",
      status: 409,
    })
    expect((await round(tokenA, r.orderId)).items).toHaveLength(2)
    expect((await round(tokenA, r.orderId)).total).toBe(60000)
  })

  it("rejects an item of another Round (order_item_not_found) without touching either Round", async () => {
    const r1 = await placeRound(tokenA, [latteId, cookieId])
    const r2 = await placeRound(tokenA, [latteId, cookieId])
    const foreignLine = (await round(tokenA, r2.orderId)).items[0]!
    await expect(cancelD1GuestOrderItem(db, tokenA, r1.orderId, foreignLine.id!)).rejects.toMatchObject({
      code: "order_item_not_found",
      status: 404,
    })
    expect((await round(tokenA, r1.orderId)).total).toBe(60000)
    expect((await round(tokenA, r2.orderId)).total).toBe(60000)
  })

  it("validates blank ids, unknown order and cancelled Round", async () => {
    const keep = await placeRound(tokenA, [latteId])
    const r = await placeRound(tokenA, [latteId, cookieId])
    const line = (await round(tokenA, r.orderId)).items[0]!
    await expect(cancelD1GuestOrderItem(db, tokenA, " ", line.id!)).rejects.toMatchObject({ code: "order_item_not_found", status: 404 })
    await expect(cancelD1GuestOrderItem(db, tokenA, r.orderId, " ")).rejects.toMatchObject({ code: "order_item_not_found" })
    await expect(cancelD1GuestOrderItem(db, tokenA, "nope", line.id!)).rejects.toMatchObject({ code: "order_not_found" })
    await expect(cancelD1GuestOrderItem(db, tokenB, r.orderId, line.id!)).rejects.toMatchObject({ code: "no_active_session" })
    await cancelD1GuestRound(db, tokenA, r.orderId)
    await expect(cancelD1GuestOrderItem(db, tokenA, r.orderId, line.id!)).rejects.toMatchObject({ code: "already_cancelled", status: 409 })
    expect((await round(tokenA, keep.orderId)).total).toBe(40000)
  })
})
