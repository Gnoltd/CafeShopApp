import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createRealSqliteD1 } from "./d1-test-harness"
import { createD1MenuItem, createD1ModifierGroup, setD1ItemModifierGroups, setD1ItemSizes } from "./menu-d1"
import { createD1StaffMember } from "./auth"
import { cancelD1Order, createD1Table, getD1TablesWithQrTokens, markD1OrderItemsServed, settleD1Rounds } from "./kds-tables-d1"
import {
  abandonD1TableSession,
  addD1CartItem,
  checkoutD1TableSessionCash,
  getD1TableByQrToken,
  getD1TableSession,
  incrementD1TableScanCountByQrToken,
  placeD1TableRound,
  removeD1CartItem,
  updateD1CartItemQuantityDelta,
} from "./table-session-d1"

// Seam: exported Table Session domain functions against real SQLite + the real D1 migrations.
// Fixtures are built through the admin menu/table functions so every price is a known literal.

let db: D1Database
let close: () => void

type Fixture = {
  tokenA: string
  tokenB: string
  tableAId: string
  latteId: string
  sizeL: string // +10,000
  milkFresh: string // +5,000 (Milk group, max 1)
  milkOat: string // +7,000 (Milk group, max 1)
  shot: string // +15,000 (Shot group)
  foreignModifier: string // belongs to a group NOT linked to the latte
  unavailableId: string
  cookieId: string // 20,000, no sizes/modifiers
}

let fx: Fixture

const baseItem = {
  categoryIds: [] as string[],
  descriptionVi: "",
  descriptionEn: "",
  icon: "coffee" as const,
  isPopular: false,
  imageUrl: null,
}

async function buildFixture(): Promise<Fixture> {
  const tableA = await createD1Table(db, { number: "T-A", locationVi: "", locationEn: "" })
  const tableB = await createD1Table(db, { number: "T-B", locationVi: "", locationEn: "" })

  const latte = await createD1MenuItem(db, {
    ...baseItem,
    nameVi: "Latte thử",
    nameEn: "Test Latte",
    basePrice: 40000,
    isAvailable: true,
    hasSizeOptions: true,
  })
  await setD1ItemSizes(db, latte.id, [
    { name: "M", priceDelta: 0 },
    { name: "L", priceDelta: 10000 },
  ])
  const milk = await createD1ModifierGroup(db, {
    nameVi: "Sữa",
    nameEn: "Milk",
    options: [
      { nameVi: "Sữa tươi", nameEn: "Fresh", priceDelta: 5000 },
      { nameVi: "Sữa yến mạch", nameEn: "Oat", priceDelta: 7000 },
    ],
  })
  const shot = await createD1ModifierGroup(db, {
    nameVi: "Shot",
    nameEn: "Shot",
    options: [{ nameVi: "Thêm shot", nameEn: "Extra shot", priceDelta: 15000 }],
  })
  const foreign = await createD1ModifierGroup(db, {
    nameVi: "Khác",
    nameEn: "Other",
    options: [{ nameVi: "Lạ", nameEn: "Foreign", priceDelta: 1 }],
  })
  await setD1ItemModifierGroups(db, latte.id, [milk.id, shot.id])

  const unavailable = await createD1MenuItem(db, {
    ...baseItem,
    nameVi: "Hết hàng",
    nameEn: "Sold out",
    basePrice: 10000,
    isAvailable: false,
    hasSizeOptions: false,
  })
  const cookie = await createD1MenuItem(db, {
    ...baseItem,
    nameVi: "Bánh quy",
    nameEn: "Cookie",
    basePrice: 20000,
    isAvailable: true,
    hasSizeOptions: false,
  })

  const sizes = (await db
    .prepare("SELECT id, name FROM menu_item_sizes WHERE menu_item_id = ?")
    .bind(latte.id)
    .all<{ id: string; name: string }>()).results

  return {
    tokenA: tableA.qrToken!,
    tokenB: tableB.qrToken!,
    tableAId: tableA.id,
    latteId: latte.id,
    sizeL: sizes.find((s) => s.name === "L")!.id,
    milkFresh: milk.options[0]!.id,
    milkOat: milk.options[1]!.id,
    shot: shot.options[0]!.id,
    foreignModifier: foreign.options[0]!.id,
    unavailableId: unavailable.id,
    cookieId: cookie.id,
  }
}

async function tableStatus(id: string) {
  return (await getD1TablesWithQrTokens(db)).find((t) => t.id === id)!.status
}


beforeEach(async () => {
  const harness = createRealSqliteD1()
  db = harness.db
  close = harness.close
  fx = await buildFixture()
})

afterEach(() => close())

describe("Guest Table lookup by QR token", () => {
  it("returns null for blank or unknown tokens and trims surrounding whitespace", async () => {
    expect(await getD1TableByQrToken(db, "")).toBeNull()
    expect(await getD1TableByQrToken(db, "   ")).toBeNull()
    expect(await getD1TableByQrToken(db, "deadbeef")).toBeNull()
    expect((await getD1TableByQrToken(db, `  ${fx.tokenA}  `))?.number).toBe("T-A")
  })

  it("counts scans by token without ever returning the qrToken, and 404s unknown tokens", async () => {
    const first = await incrementD1TableScanCountByQrToken(db, fx.tokenA)
    const second = await incrementD1TableScanCountByQrToken(db, fx.tokenA)
    expect(second.scanCount).toBe(2)
    expect(first.qrToken).toBeUndefined()
    expect(second).not.toHaveProperty("qrToken", fx.tokenA)
    await expect(incrementD1TableScanCountByQrToken(db, " ")).rejects.toMatchObject({ status: 404 })
    await expect(incrementD1TableScanCountByQrToken(db, "nope")).rejects.toMatchObject({
      code: "table_not_found",
      status: 404,
    })
  })

  it("reads an empty Table Session before anything is added, and 404s an unknown token", async () => {
    expect(await getD1TableSession(db, fx.tokenA)).toEqual({
      sessionId: null,
      hasSession: false,
      paymentPending: false,
      checkoutPromoCode: null,
      checkoutDiscountAmount: 0,
      cartItems: [],
      rounds: [],
      unpaidTotal: 0,
    })
    await expect(getD1TableSession(db, "unknown")).rejects.toMatchObject({ code: "table_not_found" })
  })
})

describe("Draft Cart: adding Menu Items", () => {
  it("prices server-side as base + size + every modifier, ignoring any client price", async () => {
    await addD1CartItem(db, fx.tokenA, {
      menuItemId: fx.latteId,
      sizeId: fx.sizeL,
      modifierIds: [fx.milkOat, fx.shot],
      quantity: 2,
    })
    const s = await getD1TableSession(db, fx.tokenA)
    // 40,000 + 10,000 + 7,000 + 15,000
    expect(s.cartItems).toHaveLength(1)
    expect(s.cartItems[0]).toMatchObject({ unitPrice: 72000, quantity: 2, version: 0, nameEn: "Test Latte" })
  })

  it("opens a Table Session and marks the Table occupied on the first add, also unlocking a legacy 'cleaning' Table", async () => {
    await db.prepare("UPDATE tables SET status = 'cleaning' WHERE id = ?").bind(fx.tableAId).run()
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    expect(await tableStatus(fx.tableAId)).toBe("occupied")
    expect((await getD1TableSession(db, fx.tokenA)).hasSession).toBe(true)
  })

  it.each([0, -1, 1.5, 100, Number.NaN])("rejects quantity %s with invalid_quantity", async (quantity) => {
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity })
    ).rejects.toMatchObject({ code: "invalid_quantity", status: 400 })
  })

  it("accepts the maximum quantity of 99 and defaults a missing quantity to 1", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 99 })
    await addD1CartItem(db, fx.tokenB, { menuItemId: fx.cookieId, modifierIds: [] })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems[0]!.quantity).toBe(99)
    expect((await getD1TableSession(db, fx.tokenB)).cartItems[0]!.quantity).toBe(1)
  })

  it("rejects a merge that would push a line above 99 and leaves the line unchanged", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 90 })
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 10 })
    ).rejects.toMatchObject({ code: "invalid_quantity" })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems[0]!.quantity).toBe(90)
  })

  it("rejects unknown and unavailable Menu Items", async () => {
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.unavailableId, modifierIds: [] })
    ).rejects.toMatchObject({ code: "menu_item_unavailable", status: 400 })
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: "missing", modifierIds: [] })
    ).rejects.toMatchObject({ code: "menu_item_unavailable" })
  })

  it("rejects a size that belongs to another Menu Item", async () => {
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, sizeId: fx.sizeL, modifierIds: [] })
    ).rejects.toMatchObject({ code: "invalid_size", status: 400 })
  })

  it("rejects modifiers not linked to the Menu Item, unknown modifiers, and duplicates", async () => {
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [fx.foreignModifier] })
    ).rejects.toMatchObject({ code: "invalid_modifier_for_menu_item" })
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: ["ghost"] })
    ).rejects.toMatchObject({ code: "invalid_modifier_for_menu_item" })
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [fx.shot, fx.shot] })
    ).rejects.toMatchObject({ code: "duplicate_modifier" })
  })

  it("rejects two options from a single-choice modifier group", async () => {
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [fx.milkFresh, fx.milkOat] })
    ).rejects.toMatchObject({ code: "too_many_modifiers_for_group", status: 400 })
  })

  it("rejects an unknown Table token without creating anything", async () => {
    await expect(
      addD1CartItem(db, "bad-token", { menuItemId: fx.cookieId, modifierIds: [] })
    ).rejects.toMatchObject({ code: "table_not_found", status: 404 })
  })

  it("merges identical lines regardless of modifier order and bumps the version", async () => {
    const first = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [fx.shot, fx.milkFresh] })
    const second = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [fx.milkFresh, fx.shot] })
    expect(second).toBe(first)
    const [line] = (await getD1TableSession(db, fx.tokenA)).cartItems
    expect(line).toMatchObject({ quantity: 2, version: 1 })
    expect(line!.modifierIds).toEqual([fx.milkFresh, fx.shot].sort())
  })

  it("keeps lines separate when size, modifiers or note differ", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [] })
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, sizeId: fx.sizeL, modifierIds: [] })
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [fx.shot] })
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [], note: "ít đá" })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems).toHaveLength(4)
  })

  it("trims notes, treats blank notes as none, merges on the trimmed note, and caps notes at 300 chars", async () => {
    const a = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: "  ít đường " })
    const b = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: "ít đường" })
    expect(b).toBe(a)
    const c = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: "   " })
    const d = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: null })
    expect(d).toBe(c)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: "x".repeat(500) })

    const notes = (await getD1TableSession(db, fx.tokenA)).cartItems.map((i) => i.note)
    expect(notes).toEqual(["ít đường", null, "x".repeat(300)])
  })

  it("caps a Table Session at 40 distinct lines but still allows merging into an existing line", async () => {
    for (let i = 0; i < 40; i++) {
      await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: `n${i}` })
    }
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: "one more" })
    ).rejects.toMatchObject({ code: "cart_limit_reached" })
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], note: "n0" })
    const s = await getD1TableSession(db, fx.tokenA)
    expect(s.cartItems).toHaveLength(40)
    expect(s.cartItems.find((i) => i.note === "n0")!.quantity).toBe(2)
  })

  it("keeps each Table's Draft Cart isolated", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    expect((await getD1TableSession(db, fx.tokenB)).hasSession).toBe(false)
  })

  it("blocks cart edits while a payment is pending on the Table Session", async () => {
    const id = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    // No D1 code path sets payment_pending today; arranged directly to pin the guard.
    await db.prepare("UPDATE table_sessions SET payment_pending = 1").run()
    await expect(
      addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    ).rejects.toMatchObject({ code: "payment_in_progress", status: 409 })
    await expect(updateD1CartItemQuantityDelta(db, fx.tokenA, id, 1)).rejects.toMatchObject({
      code: "payment_in_progress",
    })
    await expect(removeD1CartItem(db, fx.tokenA, id)).rejects.toMatchObject({ code: "payment_in_progress" })
    await expect(placeD1TableRound(db, fx.tokenA)).rejects.toMatchObject({ code: "payment_in_progress" })
  })
})

describe("Draft Cart: changing and removing lines", () => {
  let lineId: string
  beforeEach(async () => {
    lineId = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 3 })
  })

  it.each([0, 0.5, Number.NaN])("rejects delta %s", async (delta) => {
    await expect(updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, delta)).rejects.toMatchObject({
      code: "invalid_delta",
      status: 400,
    })
  })

  it("applies a delta and returns the new quantity and version", async () => {
    expect(await updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, 2, 0)).toEqual({ quantity: 5, version: 1 })
    expect(await updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, -1)).toEqual({ quantity: 4, version: 2 })
  })

  it("deletes the line when the quantity reaches exactly zero", async () => {
    expect(await updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, -3)).toMatchObject({ deleted: true })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems).toEqual([])
  })

  it("deletes the line when the delta overshoots below zero", async () => {
    expect(await updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, -10)).toMatchObject({ deleted: true })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems).toEqual([])
  })

  it("rejects a delta that would exceed 99", async () => {
    await expect(updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, 97)).rejects.toMatchObject({
      code: "invalid_quantity",
    })
  })

  it("rejects a stale expected version with 409 and keeps the quantity", async () => {
    await expect(updateD1CartItemQuantityDelta(db, fx.tokenA, lineId, 1, 7)).rejects.toMatchObject({
      code: "stale_cart_item",
      status: 409,
    })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems[0]!.quantity).toBe(3)
  })

  it("never lets another Table's token change or remove this Table's line", async () => {
    await expect(updateD1CartItemQuantityDelta(db, fx.tokenB, lineId, 1)).rejects.toMatchObject({
      code: "cart_item_not_found",
      status: 404,
    })
    await expect(removeD1CartItem(db, fx.tokenB, lineId)).rejects.toMatchObject({ code: "cart_item_not_found" })
    await expect(removeD1CartItem(db, "bad", lineId)).rejects.toMatchObject({ code: "table_not_found" })
    expect((await getD1TableSession(db, fx.tokenA)).cartItems[0]!.quantity).toBe(3)
  })

  it("removes a line", async () => {
    await removeD1CartItem(db, fx.tokenA, lineId)
    expect((await getD1TableSession(db, fx.tokenA)).cartItems).toEqual([])
    await expect(removeD1CartItem(db, fx.tokenA, lineId)).rejects.toMatchObject({ code: "cart_item_not_found" })
  })
})

describe("Round placement", () => {
  it("fails with no_active_session before any add and empty_cart once the cart is empty", async () => {
    await expect(placeD1TableRound(db, fx.tokenA)).rejects.toMatchObject({ code: "no_active_session", status: 404 })
    const id = await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await removeD1CartItem(db, fx.tokenA, id)
    await expect(placeD1TableRound(db, fx.tokenA)).rejects.toMatchObject({ code: "empty_cart", status: 400 })
  })

  it("turns the whole Draft Cart into one Round with the summed total and empties the cart", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 2, note: "giòn" })
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, sizeId: fx.sizeL, modifierIds: [fx.milkFresh] })
    const round = await placeD1TableRound(db, fx.tokenA)
    // 2 × 20,000 + (40,000 + 10,000 + 5,000)
    expect(round.total).toBe(95000)

    const s = await getD1TableSession(db, fx.tokenA)
    expect(s.cartItems).toEqual([])
    expect(s.unpaidTotal).toBe(95000)
    expect(s.rounds).toHaveLength(1)
    expect(s.rounds[0]).toMatchObject({ id: round.orderId, paymentStatus: "pending", total: 95000, taxAmount: 0 })
    expect(s.rounds[0]!.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nameVi: "Bánh quy", nameEn: "Cookie", quantity: 2, unitPrice: 20000, note: "giòn" }),
        expect.objectContaining({ nameVi: "Latte thử", nameEn: "Test Latte", quantity: 1, unitPrice: 55000, note: null }),
      ])
    )
  })

  it("replays the same submissionId without a second order, while a new submissionId needs a fresh cart", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const r1 = await placeD1TableRound(db, fx.tokenA, "sub-1")
    expect(await placeD1TableRound(db, fx.tokenA, "sub-1")).toEqual(r1)
    await expect(placeD1TableRound(db, fx.tokenA, "sub-2")).rejects.toMatchObject({ code: "empty_cart" })

    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 3 })
    const r2 = await placeD1TableRound(db, fx.tokenA, "sub-2")
    expect(r2.orderId).not.toBe(r1.orderId)
    const s = await getD1TableSession(db, fx.tokenA)
    expect(s.rounds.map((r) => r.total)).toEqual([20000, 60000])
    expect(s.unpaidTotal).toBe(80000)
  })

  it("keeps the price the guest saw in the cart even if the admin changes it before the Round", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await db.prepare("UPDATE menu_items SET base_price = 99000 WHERE id = ?").bind(fx.cookieId).run()
    expect((await placeD1TableRound(db, fx.tokenA)).total).toBe(20000)
  })
})

describe("Abandoning a Table Session", () => {
  it("returns false for a Table with no session and 404s an unknown token", async () => {
    expect(await abandonD1TableSession(db, fx.tokenA)).toBe(false)
    await expect(abandonD1TableSession(db, "bad")).rejects.toMatchObject({ code: "table_not_found" })
  })

  it("discards a draft-only session, frees the Table, and starts a new session on the next add", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const before = (await getD1TableSession(db, fx.tokenA)).sessionId
    expect(await abandonD1TableSession(db, fx.tokenA)).toBe(true)
    expect(await tableStatus(fx.tableAId)).toBe("available")
    expect((await getD1TableSession(db, fx.tokenA)).hasSession).toBe(false)

    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const after = await getD1TableSession(db, fx.tokenA)
    expect(after.sessionId).not.toBe(before)
    expect(after.cartItems).toHaveLength(1)
  })

  it("refuses to abandon once a Round exists, keeping cart and Table intact", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await placeD1TableRound(db, fx.tokenA)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    expect(await abandonD1TableSession(db, fx.tokenA)).toBe(false)
    expect((await getD1TableSession(db, fx.tokenA)).cartItems).toHaveLength(1)
    expect(await tableStatus(fx.tableAId)).toBe("occupied")
  })
})

describe("Bill Request (cash checkout)", () => {
  it("fails with no_active_session and nothing_to_pay before any Round", async () => {
    await expect(checkoutD1TableSessionCash(db, fx.tokenA)).rejects.toMatchObject({ code: "no_active_session" })
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await expect(checkoutD1TableSessionCash(db, fx.tokenA)).rejects.toMatchObject({
      code: "nothing_to_pay",
      status: 400,
    })
  })

  it("charges every unpaid Round, marks them cash, and leaves the Draft Cart out of the bill", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const r1 = await placeD1TableRound(db, fx.tokenA)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [], quantity: 2 })
    const r2 = await placeD1TableRound(db, fx.tokenA)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [] })

    const bill = await checkoutD1TableSessionCash(db, fx.tokenA)
    expect(bill.chargeTotal).toBe(60000)
    expect(bill.orderIds.sort()).toEqual([r1.orderId, r2.orderId].sort())
    const s = await getD1TableSession(db, fx.tokenA)
    expect(s.rounds.every((r) => r.paymentMethod === "cash")).toBe(true)
    expect(s.paymentPending).toBe(false)
  })

  it("excludes a cancelled Round from both the bill and the unpaid total", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const kept = await placeD1TableRound(db, fx.tokenA)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.latteId, modifierIds: [] })
    const dropped = await placeD1TableRound(db, fx.tokenA)
    const staff = await createD1StaffMember(db, { fullName: "Lan", email: "lan@test.vn", role: "staff" })
    await cancelD1Order(db, dropped.orderId, {
      actorUserId: staff.userId,
      actorName: "Lan",
      actorRole: "staff",
      reason: "Khách đổi ý",
    })

    expect((await getD1TableSession(db, fx.tokenA)).unpaidTotal).toBe(20000)
    const bill = await checkoutD1TableSessionCash(db, fx.tokenA)
    expect(bill).toMatchObject({ chargeTotal: 20000, orderIds: [kept.orderId] })
  })
})

describe("Table occupancy follows its Table Session", () => {
  // The single rule: a Table is occupied exactly while it has an active Table Session.
  async function expectConsistent(expectedOpen: boolean) {
    expect((await getD1TableSession(db, fx.tokenA)).hasSession).toBe(expectedOpen)
    expect(await tableStatus(fx.tableAId)).toBe(expectedOpen ? "occupied" : "available")
  }
  const cancelBy = async (orderId: string) => {
    const staff = await createD1StaffMember(db, { fullName: "Lan", email: `lan${orderId}@test.vn`, role: "staff" })
    await cancelD1Order(db, orderId, { actorUserId: staff.userId, actorName: "Lan", actorRole: "staff", reason: "Khách đổi ý" })
  }

  it("opens on the first add, survives a cancel while the Draft Cart holds items, closes on abandon", async () => {
    await expectConsistent(false)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await expectConsistent(true)
    const r = await placeD1TableRound(db, fx.tokenA)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await cancelBy(r.orderId)
    await expectConsistent(true) // Draft Cart still has a line
    expect(await abandonD1TableSession(db, fx.tokenA)).toBe(true)
    await expectConsistent(false)
  })

  it("closes when the last open Round is cancelled with an empty Draft Cart", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const r = await placeD1TableRound(db, fx.tokenA)
    await cancelBy(r.orderId)
    await expectConsistent(false)
  })

  it("closes when the last Round is paid and served, and reopens for the next guests", async () => {
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    const r = await placeD1TableRound(db, fx.tokenA)
    await settleD1Rounds(db, [r.orderId])
    await expectConsistent(true) // paid, not yet served
    await markD1OrderItemsServed(db, [r.orderId])
    await expectConsistent(false)
    await addD1CartItem(db, fx.tokenA, { menuItemId: fx.cookieId, modifierIds: [] })
    await expectConsistent(true)
  })
})
