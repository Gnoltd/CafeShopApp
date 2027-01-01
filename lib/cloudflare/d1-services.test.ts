import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createRealSqliteD1 } from "./d1-test-harness"
import {
  D1MenuError,
  createD1Category,
  createD1MenuItem,
  createD1ModifierGroup,
  deleteD1Category,
  detectVerifiedImageType,
  getD1PublicMenuData,
  getD1ShopSettings,
  setD1ItemCategories,
  setD1ItemModifierGroups,
  setD1ItemSizes,
  updateD1ModifierGroup,
  updateD1ShopSettings,
} from "./menu-d1"
import {
  D1TableSessionError,
  abandonD1TableSession,
  addD1CartItem,
  cancelD1GuestOrderItem,
  cancelD1GuestRound,
  checkoutD1TableSessionCash,
  getD1TableByQrToken,
  getD1TableSession,
  incrementD1TableScanCount,
  placeD1TableRound,
  removeD1CartItem,
  updateD1CartItemQuantityDelta,
} from "./table-session-d1"
import {
  D1KdsError,
  advanceD1OrderItemStatus,
  cancelD1Order,
  confirmD1ConsolidatedOrderPayment,
  confirmD1KitchenOrder,
  confirmD1OrderPayment,
  confirmD1TablePayment,
  createD1Table,
  getD1ActiveSessionTableIds,
  getD1CancelledOrders,
  getD1KitchenOrders,
  getD1PaidOrders,
  getD1TablesWithQrTokens,
  markD1OrderItemsServed,
  recallD1LastCompletedOrder,
  regenerateD1TableQrToken,
} from "./kds-tables-d1"
import { createD1StaffMember } from "./auth"

describe("Cloudflare D1 End-to-End Services (Real SQLite + Migrations + Triggers)", () => {
  let db: D1Database
  let close: () => void

  beforeEach(() => {
    const harness = createRealSqliteD1()
    db = harness.db
    close = harness.close
  })

  afterEach(() => {
    close()
  })

  it("validates image magic bytes and rejects disguised HTML/SVG or oversized buffers", () => {
    expect(detectVerifiedImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toEqual({
      mimeType: "image/jpeg",
      extension: "jpg",
    })
    expect(
      detectVerifiedImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ).toEqual({ mimeType: "image/png", extension: "png" })
    expect(
      detectVerifiedImageType(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
      )
    ).toEqual({ mimeType: "image/webp", extension: "webp" })
    expect(detectVerifiedImageType(new TextEncoder().encode("<svg><script>alert(1)</script></svg>"))).toBeNull()
    expect(detectVerifiedImageType(new Uint8Array(0))).toBeNull()
  })

  it("serves seeded PhaDinCafe catalog, enforces category FK delete restrict, and persists settings", async () => {
    const catalog = await getD1PublicMenuData(db)
    expect(catalog.categories).toHaveLength(5)
    expect(catalog.items).toHaveLength(27)
    expect(catalog.items[0]!.sizes.length).toBeGreaterThanOrEqual(2)

    // Deleting an in-use seeded category fails with 409 category_in_use.
    await expect(deleteD1Category(db, catalog.categories[0]!.id)).rejects.toMatchObject({
      code: "category_in_use",
      status: 409,
    })

    // Creating & deleting an unused category succeeds.
    const extraCat = await createD1Category(db, { nameVi: "Theo Mùa", nameEn: "Seasonal", sortOrder: 9 })
    await deleteD1Category(db, extraCat.id)

    // Create item + modifier group + sizes + links cleanly.
    const group = await createD1ModifierGroup(db, { nameVi: "Thêm Shot", nameEn: "Extra Shot", priceDelta: 10000 })
    const item = await createD1MenuItem(db, {
      categoryIds: [catalog.categories[0]!.id],
      nameVi: "Cold Brew",
      nameEn: "Cold Brew",
      descriptionVi: "Ủ lạnh 18 giờ",
      descriptionEn: "18h slow steeped",
      basePrice: 40000,
      icon: "coffee",
      isAvailable: true,
      isPopular: false,
      hasSizeOptions: true,
    })
    await setD1ItemCategories(db, item.id, [catalog.categories[0]!.id])
    await setD1ItemModifierGroups(db, item.id, [group.id])
    await setD1ItemSizes(db, item.id, [
      { name: "M", priceDelta: 0 },
      { name: "L", priceDelta: 8000 },
    ])

    await updateD1ShopSettings(db, {
      shopName: "PhaDinCafe Hà Nội",
      address: "Cầu Giấy, Hà Nội",
      phone: "0901234567",
      openingHours: "07:00 - 22:30",
    })
    const settings = await getD1ShopSettings(db)
    expect(settings).toEqual({
      shopName: "PhaDinCafe Hà Nội",
      address: "Cầu Giấy, Hà Nội",
      phone: "0901234567",
      openingHours: "07:00 - 22:30",
    })

    await expect(
      updateD1ShopSettings(db, { shopName: "   ", address: "", phone: "", openingHours: "" })
    ).rejects.toBeInstanceOf(D1MenuError)
  })

  it("runs the full guest QR -> shared cart -> idempotent round -> KDS -> cash settlement lifecycle", async () => {
    const tables = await getD1TablesWithQrTokens(db)
    const table1 = tables[0]!
    expect(table1.qrToken).toMatch(/^[0-9a-f]{32}$/)

    // Guest scans QR -> lookup returns table, incrementScanCount never returns qrToken.
    const lookedUp = await getD1TableByQrToken(db, table1.qrToken!)
    expect(lookedUp?.id).toBe(table1.id)
    const scanned = await incrementD1TableScanCount(db, table1.id)
    expect(scanned.scanCount).toBe(1)
    expect(scanned.qrToken).toBeUndefined()

    // Pick Black Coffee (25,000) + Size L (+8,000) = 33,000 server-priced.
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const sizeL = blackCoffee.sizes.find((s) => s.name === "L")!

    const cartItemId = await addD1CartItem(db, table1.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: sizeL.id,
      modifierIds: [],
      note: "Ít đá",
      quantity: 2,
    })

    // Adding the exact same item merges & bumps optimistic version.
    const mergedId = await addD1CartItem(db, table1.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: sizeL.id,
      modifierIds: [],
      note: "Ít đá",
      quantity: 1,
    })
    expect(mergedId).toBe(cartItemId)

    let session = await getD1TableSession(db, table1.qrToken!)
    expect(session.hasSession).toBe(true)
    expect(session.cartItems).toHaveLength(1)
    expect(session.cartItems[0]).toMatchObject({
      unitPrice: 33000,
      quantity: 3,
      version: 1,
    })

    // Stale version fails with 409 stale_cart_item; valid version updates quantity.
    await expect(
      updateD1CartItemQuantityDelta(db, table1.qrToken!, cartItemId, -1, 0)
    ).rejects.toMatchObject({ code: "stale_cart_item", status: 409 })

    await updateD1CartItemQuantityDelta(db, table1.qrToken!, cartItemId, -1, 1)
    session = await getD1TableSession(db, table1.qrToken!)
    expect(session.cartItems[0]!.quantity).toBe(2)

    // Place round idempotently with submissionId -> replays exact same orderId without double charging.
    const submissionId = crypto.randomUUID()
    const round1 = await placeD1TableRound(db, table1.qrToken!, submissionId)
    expect(round1.total).toBe(66000)

    const replay = await placeD1TableRound(db, table1.qrToken!, submissionId)
    expect(replay).toEqual(round1)

    // Cannot abandon a session once a round has been placed.
    expect(await abandonD1TableSession(db, table1.qrToken!)).toBe(false)

    // Staff sees active session table & KDS ticket.
    const activeIds = await getD1ActiveSessionTableIds(db)
    expect(activeIds).toContain(table1.id)

    let kdsOrders = await getD1KitchenOrders(db)
    expect(kdsOrders).toHaveLength(1)
    expect(kdsOrders[0]!.items[0]!.status).toBe("preparing")

    // KDS advances item -> ready (trigger updates order status -> ready).
    await advanceD1OrderItemStatus(db, kdsOrders[0]!.items[0]!.id, "ready")
    kdsOrders = await getD1KitchenOrders(db)
    expect(kdsOrders[0]!.status).toBe("ready")

    // Staff hands over ticket -> served.
    await markD1OrderItemsServed(db, [round1.orderId])
    kdsOrders = await getD1KitchenOrders(db)
    expect(kdsOrders[0]!.status).toBe("served")

    // Guest requests cash bill -> sets payment_method = 'cash'.
    const bill = await checkoutD1TableSessionCash(db, table1.qrToken!)
    expect(bill.chargeTotal).toBe(66000)

    // Staff confirms cash payment -> triggers complete order, close session, and return table to available.
    const settled = await confirmD1TablePayment(db, table1.id, "cash")
    expect(settled).toBe(1)

    // KDS ticket cleared, table session closed, table status = available (ready for next guest immediately).
    expect(await getD1KitchenOrders(db)).toHaveLength(0)
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(table1.id)
    const updatedTable = await getD1TableByQrToken(db, table1.qrToken!)
    expect(updatedTable?.status).toBe("available")

    // Next guest scanning the same settled table can immediately start a fresh session and add items.
    const nextGuestCartItemId = await addD1CartItem(db, table1.qrToken!, {
      menuItemId: blackCoffee.id,
      modifierIds: [],
      quantity: 1,
    })
    expect(nextGuestCartItemId).toBeTruthy()
    expect((await getD1TableByQrToken(db, table1.qrToken!))?.status).toBe("occupied")
    await removeD1CartItem(db, table1.qrToken!, nextGuestCartItemId)
    expect(await abandonD1TableSession(db, table1.qrToken!)).toBe(true)

    // Adding an invalid cart quantity still raises D1TableSessionError.
    await expect(
      addD1CartItem(db, table1.qrToken!, { menuItemId: blackCoffee.id, modifierIds: [], quantity: 0 })
    ).rejects.toBeInstanceOf(D1TableSessionError)

    // Recall brings the just-settled dine-in Round back to "ready" (its Table has no new session),
    // and handing it over again completes it.
    await recallD1LastCompletedOrder(db)
    const recalled = await getD1KitchenOrders(db)
    expect(recalled.map((o) => o.status)).toEqual(["ready"])
    await markD1OrderItemsServed(db, recalled.map((o) => o.id))
    expect(await getD1KitchenOrders(db)).toEqual([])

    // Staff table CRUD & QR rotation.
    const createdTable = await createD1Table(db, {
      number: "99",
      locationVi: "Sân thượng",
      locationEn: "Rooftop",
    })
    const rotated = await regenerateD1TableQrToken(db, createdTable.id)
    expect(rotated.qrToken).not.toBe(createdTable.qrToken)
    expect(rotated.qrToken).toMatch(/^[0-9a-f]{32}$/)

    // Abandoning an unsubmitted draft session clears cart & returns true.
    const draftItemId = await addD1CartItem(db, rotated.qrToken!, {
      menuItemId: blackCoffee.id,
      modifierIds: [],
      quantity: 1,
    })
    await removeD1CartItem(db, rotated.qrToken!, draftItemId)
    expect(await abandonD1TableSession(db, rotated.qrToken!)).toBe(true)

    await expect(advanceD1OrderItemStatus(db, "x", "bogus" as never)).rejects.toBeInstanceOf(D1KdsError)
  })

  it("supports per-item Sweetness options, customer notes, KDS confirmOrder, per-order QR/cash settle, and revenue report", async () => {
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const pureJuice = catalog.items.find((i) => i.nameEn === "Orange Pineapple Juice")!

    // Sweetness is attached per-item: coffee has it in canonical 100->0 order; pure pressed juice does not.
    const sweetnessGroup = blackCoffee.modifierGroups.find((g) => g.nameEn === "Sweetness")
    expect(sweetnessGroup).toBeDefined()
    expect(sweetnessGroup!.options.map((o) => o.nameEn)).toEqual([
      "100% Sugar",
      "70% Sugar (Less Sweet)",
      "50% Sugar (Half Sugar)",
      "30% Sugar (Light Sugar)",
      "0% Sugar (No Sugar)",
    ])
    expect(pureJuice.modifierGroups.some((g) => g.nameEn === "Sweetness")).toBe(false)

    const sugar50 = sweetnessGroup!.options[2]!
    const sugar0 = sweetnessGroup!.options[4]!
    const tables = await getD1TablesWithQrTokens(db)
    const table = tables[0]!

    // Round 1: Black Coffee 50% sugar + customer note.
    await addD1CartItem(db, table.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [sugar50.id],
      note: "Ít đá, mang ra trước",
      quantity: 1,
    })
    const round1 = await placeD1TableRound(db, table.qrToken!, crypto.randomUUID())

    // Round 2 on same table: Black Coffee 0% sugar + different note.
    await addD1CartItem(db, table.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[1]!.id,
      modifierIds: [sugar0.id],
      note: "Không ống hút",
      quantity: 1,
    })
    const round2 = await placeD1TableRound(db, table.qrToken!, crypto.randomUUID())

    let kds = await getD1KitchenOrders(db)
    expect(kds).toHaveLength(2)
    expect(kds[0]!.status).toBe("paid")
    expect(kds[0]!.items[0]!.modifierNames.map((m) => m.nameVi)).toContain("50% Đường (Nửa đường)")
    expect(kds[0]!.items[0]!.note).toBe("Ít đá, mang ra trước")

    // confirmOrder moves ONLY paid -> preparing without touching item statuses, and is idempotent.
    await confirmD1KitchenOrder(db, round1.orderId)
    await confirmD1KitchenOrder(db, round1.orderId)
    kds = await getD1KitchenOrders(db)
    expect(kds.find((o) => o.id === round1.orderId)!.status).toBe("preparing")
    expect(kds.find((o) => o.id === round1.orderId)!.items[0]!.status).toBe("preparing")
    expect(kds.find((o) => o.id === round2.orderId)!.status).toBe("paid")

    // Tick Round 1 item -> ready -> served, then settle Round 1 via QR.
    const r1ItemId = kds.find((o) => o.id === round1.orderId)!.items[0]!.id
    await advanceD1OrderItemStatus(db, r1ItemId, "ready")
    await markD1OrderItemsServed(db, [round1.orderId])
    expect(await confirmD1OrderPayment(db, round1.orderId, "qr")).toBe(1)

    // Round 1 is completed, but Round 2 is still active so table stays occupied & session stays active!
    kds = await getD1KitchenOrders(db)
    expect(kds.map((o) => o.id)).toEqual([round2.orderId])
    expect(await getD1ActiveSessionTableIds(db)).toContain(table.id)
    expect((await getD1TableByQrToken(db, table.qrToken!))?.status).toBe("occupied")

    // Confirm, ready, serve, and settle Round 2 via cash -> now table flips to cleaning & session closes.
    await confirmD1KitchenOrder(db, round2.orderId)
    const r2ItemId = kds[0]!.items[0]!.id
    await advanceD1OrderItemStatus(db, r2ItemId, "ready")
    await markD1OrderItemsServed(db, [round2.orderId])
    expect(await confirmD1OrderPayment(db, round2.orderId, "cash")).toBe(1)

    expect(await getD1KitchenOrders(db)).toHaveLength(0)
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(table.id)
    expect((await getD1TableByQrToken(db, table.qrToken!))?.status).toBe("available")

    // Revenue query returns both paid orders with distinct methods (qr vs cash) and paidAt populated.
    const fromIso = new Date(Date.now() - 60_000).toISOString()
    const toIso = new Date(Date.now() + 60_000).toISOString()
    const paidOrders = await getD1PaidOrders(db, fromIso, toIso)
    expect(paidOrders).toHaveLength(2)
    const byId = new Map(paidOrders.map((o) => [o.id, o]))
    expect(byId.get(round1.orderId)).toMatchObject({
      paymentMethod: "qr",
      paymentStatus: "paid",
      total: 25000,
    })
    expect(byId.get(round1.orderId)!.paidAt).toBeTypeOf("number")
    expect(byId.get(round2.orderId)).toMatchObject({
      paymentMethod: "cash",
      paymentStatus: "paid",
      total: 33000,
    })
    expect(byId.get(round2.orderId)!.paidAt).toBeTypeOf("number")

    // Admin can create a multi-option group (Ice Level), edit options & reorder, and gets 409 if deleting an option used in past orders.
    const iceGroup = await createD1ModifierGroup(db, {
      nameVi: "Lượng Đá",
      nameEn: "Ice Level",
      required: false,
      options: [
        { nameVi: "Đá bình thường", nameEn: "Normal Ice", priceDelta: 0 },
        { nameVi: "Ít đá", nameEn: "Less Ice", priceDelta: 0 },
        { nameVi: "Không đá", nameEn: "No Ice", priceDelta: 0 },
      ],
    })
    expect(iceGroup.options).toHaveLength(3)

    const updatedIce = await updateD1ModifierGroup(db, iceGroup.id, {
      nameVi: "Mức Đá",
      nameEn: "Ice Level",
      required: false,
      options: [
        { id: iceGroup.options[1]!.id, nameVi: "Ít đá", nameEn: "Less Ice", priceDelta: 0 },
        { id: iceGroup.options[0]!.id, nameVi: "Đá bình thường", nameEn: "Normal Ice", priceDelta: 0 },
        { nameVi: "Đá riêng", nameEn: "Ice on Side", priceDelta: 2000 },
      ],
    })
    expect(updatedIce.nameVi).toBe("Mức Đá")
    expect(updatedIce.options.map((o) => o.nameVi)).toEqual(["Ít đá", "Đá bình thường", "Đá riêng"])
    expect(updatedIce.options[0]!.id).toBe(iceGroup.options[1]!.id)

    // Trying to remove sugar50 (already referenced by round1 order_item_modifiers) is cleanly rejected with 409 modifier_in_use.
    await expect(
      updateD1ModifierGroup(db, sweetnessGroup!.id, {
        nameVi: "Độ Ngọt",
        nameEn: "Sweetness",
        required: false,
        options: sweetnessGroup!.options
          .filter((o) => o.id !== sugar50.id)
          .map((o) => ({ id: o.id, nameVi: o.nameVi, nameEn: o.nameEn, priceDelta: o.priceDelta })),
      })
    ).rejects.toMatchObject({ code: "modifier_in_use", status: 409 })
  })

  it("consolidates multiple served unpaid rounds from the same table into one single paid order and rejects cross-table merges", async () => {
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const milkCoffee = catalog.items.find((i) => i.nameEn === "Milk Coffee")!
    const tables = await getD1TablesWithQrTokens(db)
    const table2 = tables[1]!
    const table3 = tables[2]!

    // Table 2 places Round 1 (Black Coffee M = 25,000) and staff hands it over (served, unpaid).
    await addD1CartItem(db, table2.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      note: "Ít đá",
      quantity: 1,
    })
    const round1 = await placeD1TableRound(db, table2.qrToken!, crypto.randomUUID())
    await markD1OrderItemsServed(db, [round1.orderId])

    // Table 2 later places Round 2 (Milk Coffee M = 29,000) and staff hands it over too.
    await addD1CartItem(db, table2.qrToken!, {
      menuItemId: milkCoffee.id,
      sizeId: milkCoffee.sizes[0]!.id,
      modifierIds: [],
      note: "Nhiều sữa",
      quantity: 2,
    })
    const round2 = await placeD1TableRound(db, table2.qrToken!, crypto.randomUUID())
    await markD1OrderItemsServed(db, [round2.orderId])

    // Table 3 places an unrelated round (used to assert cross-table merge is rejected).
    await addD1CartItem(db, table3.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const table3Round = await placeD1TableRound(db, table3.qrToken!, crypto.randomUUID())
    await markD1OrderItemsServed(db, [table3Round.orderId])

    await expect(
      confirmD1ConsolidatedOrderPayment(db, [round1.orderId, table3Round.orderId], "qr")
    ).rejects.toMatchObject({ code: "cross_table_merge", status: 400 })

    // Consolidate & pay Table 2's 2 rounds via QR into ONE single order!
    const merged = await confirmD1ConsolidatedOrderPayment(db, [round2.orderId, round1.orderId], "qr")
    expect(merged).toEqual({ primaryOrderId: round1.orderId, mergedCount: 2 })

    // Table 2 session is closed and table returns to available, while Table 3 stays active.
    expect((await getD1TableByQrToken(db, table2.qrToken!))?.status).toBe("available")
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(table2.id)
    expect(await getD1ActiveSessionTableIds(db)).toContain(table3.id)

    // Revenue query sees ONLY ONE merged paid order for Table 2 with all 2 line items & 83,000 total!
    const fromIso = new Date(Date.now() - 60_000).toISOString()
    const toIso = new Date(Date.now() + 60_000).toISOString()
    const paid = await getD1PaidOrders(db, fromIso, toIso)
    expect(paid).toHaveLength(1)
    expect(paid[0]).toMatchObject({
      id: round1.orderId,
      paymentMethod: "qr",
      paymentStatus: "paid",
      total: 83000,
    })
    expect(paid[0]!.items).toHaveLength(2)
    expect(paid[0]!.items.map((i) => i.note).sort()).toEqual(["Nhiều sữa", "Ít đá"])
  })

  it("prevents duplicate round orders under concurrent submission, enforces cart line cap, chunks >100 hydrated orders, and blocks unsafe imageUrl", async () => {
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const tables = await getD1TablesWithQrTokens(db)
    const table = tables[3]!

    // Unsafe imageUrl schemes are rejected.
    await expect(
      createD1MenuItem(db, {
        categoryIds: [catalog.categories[0]!.id],
        nameVi: "Bad Img",
        nameEn: "Bad Img",
        descriptionVi: "",
        descriptionEn: "",
        basePrice: 20000,
        icon: "coffee",
        isAvailable: true,
        isPopular: false,
        imageUrl: "javascript:alert(1)",
        hasSizeOptions: false,
      })
    ).rejects.toMatchObject({ code: "invalid_image_url", status: 400 })

    // Concurrent placeD1TableRound with two distinct submissionIds produces exactly 1 order.
    await addD1CartItem(db, table.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const settled = await Promise.allSettled([
      placeD1TableRound(db, table.qrToken!, crypto.randomUUID()),
      placeD1TableRound(db, table.qrToken!, crypto.randomUUID()),
    ])
    const fulfilled = settled.filter((r) => r.status === "fulfilled")
    const rejected = settled.filter((r) => r.status === "rejected")
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)

    // Max 40 distinct cart lines per session cap.
    const table5 = tables[4]!
    for (let i = 0; i < 40; i++) {
      await addD1CartItem(db, table5.qrToken!, {
        menuItemId: blackCoffee.id,
        sizeId: blackCoffee.sizes[0]!.id,
        modifierIds: [],
        note: `line-${i}`,
        quantity: 1,
      })
    }
    await expect(
      addD1CartItem(db, table5.qrToken!, {
        menuItemId: blackCoffee.id,
        sizeId: blackCoffee.sizes[0]!.id,
        modifierIds: [],
        note: "line-overflow",
        quantity: 1,
      })
    ).rejects.toMatchObject({ code: "cart_limit_reached", status: 400 })

    // Revenue date range > 93 days is rejected.
    await expect(
      getD1PaidOrders(db, "2026-01-01T00:00:00.000Z", "2026-12-31T00:00:00.000Z")
    ).rejects.toMatchObject({ code: "range_too_large", status: 400 })

    // Hydrating >100 orders (105 orders) succeeds cleanly via D1 IN-clause chunking.
    const table6 = tables[5]!
    for (let i = 0; i < 105; i++) {
      await addD1CartItem(db, table6.qrToken!, {
        menuItemId: blackCoffee.id,
        sizeId: blackCoffee.sizes[0]!.id,
        modifierIds: [],
        quantity: 1,
      })
      await placeD1TableRound(db, table6.qrToken!, crypto.randomUUID())
    }
    const allKds = await getD1KitchenOrders(db)
    expect(allKds.length).toBeGreaterThanOrEqual(105)
  })

  it("unlocks legacy cleaning tables, records full payment audit trail, and enforces anti-fraud order cancellation rules", async () => {
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const tables = await getD1TablesWithQrTokens(db)
    const table1 = tables[0]!
    const table2 = tables[1]!

    const staff = await createD1StaffMember(db, {
      fullName: "Lan Thu Ngân",
      email: "lan.staff@phadincafe.vn",
      role: "staff",
    })
    const manager = await createD1StaffMember(db, {
      fullName: "Minh Quản Lý",
      email: "minh.manager@phadincafe.vn",
      role: "manager",
    })

    // 1. Legacy table manually stuck in `cleaning` must STILL allow next guest to order cleanly.
    await db.prepare("UPDATE tables SET status = 'cleaning' WHERE id = ?").bind(table1.id).run()
    await addD1CartItem(db, table1.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 2,
    })
    const round1 = await placeD1TableRound(db, table1.qrToken!, crypto.randomUUID()) // 50,000
    expect((await getD1TableByQrToken(db, table1.qrToken!))?.status).toBe("occupied")
    await markD1OrderItemsServed(db, [round1.orderId])

    // 2. Payment audit trail: reject insufficient cash (< 50,000), accept 100,000 and log change 50,000 + actor!
    await expect(
      confirmD1ConsolidatedOrderPayment(db, [round1.orderId], "cash", {
        actorUserId: staff.userId,
        actorName: "Lan Thu Ngân",
        actorRole: "staff",
        amountReceived: 40000,
      })
    ).rejects.toMatchObject({ code: "insufficient_amount_received", status: 400 })

    await confirmD1ConsolidatedOrderPayment(db, [round1.orderId], "cash", {
      actorUserId: staff.userId,
      actorName: "Lan Thu Ngân",
      actorRole: "staff",
      amountReceived: 100000,
    })

    // Table returns immediately to `available` and revenue query exposes cashier + amountReceived!
    expect((await getD1TableByQrToken(db, table1.qrToken!))?.status).toBe("available")
    const fromIso = new Date(Date.now() - 60_000).toISOString()
    const toIso = new Date(Date.now() + 60_000).toISOString()
    const paidOrders = await getD1PaidOrders(db, fromIso, toIso)
    expect(paidOrders).toHaveLength(1)
    expect(paidOrders[0]).toMatchObject({
      id: round1.orderId,
      paidBy: staff.userId,
      paidByName: "Lan Thu Ngân",
      amountReceived: 100000,
      total: 50000,
    })

    const auditPayRow = await db
      .prepare("SELECT * FROM order_audit_logs WHERE order_id = ? AND action = 'payment_confirmed'")
      .bind(round1.orderId)
      .first<{
        actor_user_id: string
        actor_name: string
        actor_role: string
        payment_method: string
        expected_amount: number
        amount_received: number
        change_amount: number
      }>()
    expect(auditPayRow).toMatchObject({
      actor_user_id: staff.userId,
      actor_name: "Lan Thu Ngân",
      actor_role: "staff",
      payment_method: "cash",
      expected_amount: 50000,
      amount_received: 100000,
      change_amount: 50000,
    })

    // 3. Anti-fraud cancellation guardrails:
    // 3a. Paid/completed order CANNOT be cancelled even by manager!
    await expect(
      cancelD1Order(db, round1.orderId, {
        actorUserId: manager.userId,
        actorName: "Minh Quản Lý",
        actorRole: "admin",
        reason: "Thử hủy đơn đã thu tiền",
      })
    ).rejects.toMatchObject({ code: "cannot_cancel_paid_order", status: 409 })

    // 3b. Staff can cancel an unserved unpaid order with a valid reason (and empty reason fails with 400).
    await addD1CartItem(db, table2.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const unservedOrder = await placeD1TableRound(db, table2.qrToken!, crypto.randomUUID())

    await expect(
      cancelD1Order(db, unservedOrder.orderId, {
        actorUserId: staff.userId,
        actorName: "Lan Thu Ngân",
        actorRole: "staff",
        reason: "  ",
      })
    ).rejects.toMatchObject({ code: "cancel_reason_required", status: 400 })

    const cancelled1 = await cancelD1Order(db, unservedOrder.orderId, {
      actorUserId: staff.userId,
      actorName: "Lan Thu Ngân",
      actorRole: "staff",
      reason: "Khách đặt nhầm món",
    })
    expect(cancelled1).toEqual({ orderId: unservedOrder.orderId, priorStatus: "paid" })

    // Table 2 immediately returns to `available` and session closes; double cancel returns 409!
    expect((await getD1TableByQrToken(db, table2.qrToken!))?.status).toBe("available")
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(table2.id)
    await expect(
      cancelD1Order(db, unservedOrder.orderId, {
        actorUserId: staff.userId,
        actorName: "Lan Thu Ngân",
        actorRole: "staff",
        reason: "Hủy lần 2",
      })
    ).rejects.toMatchObject({ code: "already_cancelled", status: 409 })

    // 3c. Served-unpaid order: staff is BLOCKED (403), manager is ALLOWED, and excluded from guest unpaidTotal!
    await addD1CartItem(db, table2.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const servedOrderA = await placeD1TableRound(db, table2.qrToken!, crypto.randomUUID())
    await addD1CartItem(db, table2.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const servedOrderB = await placeD1TableRound(db, table2.qrToken!, crypto.randomUUID())
    await markD1OrderItemsServed(db, [servedOrderA.orderId, servedOrderB.orderId])

    await expect(
      cancelD1Order(db, servedOrderA.orderId, {
        actorUserId: staff.userId,
        actorName: "Lan Thu Ngân",
        actorRole: "staff",
        reason: "Khách bỏ về",
      })
    ).rejects.toMatchObject({ code: "manager_required_for_served_cancel", status: 403 })

    await cancelD1Order(db, servedOrderA.orderId, {
      actorUserId: manager.userId,
      actorName: "Minh Quản Lý",
      actorRole: "manager",
      reason: "Đổ ly khi mang ra bàn",
    })

    // Remaining unpaidTotal and checkout only count servedOrderB (25,000), NOT cancelled servedOrderA!
    const liveSession = await getD1TableSession(db, table2.qrToken!)
    expect(liveSession.unpaidTotal).toBe(25000)
    const bill = await checkoutD1TableSessionCash(db, table2.qrToken!)
    expect(bill.chargeTotal).toBe(25000)
    expect(bill.orderIds).toEqual([servedOrderB.orderId])

    // Cancelled orders appear in /admin/revenue audit view with actor & reason.
    const cancelledOrders = await getD1CancelledOrders(db, fromIso, toIso)
    expect(cancelledOrders).toHaveLength(2)
    expect(cancelledOrders.map((o) => o.cancelReason).sort()).toEqual([
      "Khách đặt nhầm món",
      "Đổ ly khi mang ra bàn",
    ])
  })

  it("allows guests to cancel individual items or a full round ONLY before counter confirms, and guards race conditions", async () => {
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const milkCoffee = catalog.items.find((i) => i.nameEn === "Milk Coffee")!
    const tables = await getD1TablesWithQrTokens(db)
    const table = tables[3]!

    // Guest places a 2-item round (Black Coffee M = 25,000 + Milk Coffee M = 29,000 = 54,000).
    await addD1CartItem(db, table.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    await addD1CartItem(db, table.qrToken!, {
      menuItemId: milkCoffee.id,
      sizeId: milkCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const round = await placeD1TableRound(db, table.qrToken!, crypto.randomUUID())
    expect(round.total).toBe(54000)

    let session = await getD1TableSession(db, table.qrToken!)
    expect(session.rounds).toHaveLength(1)
    expect(session.rounds[0]!.items).toHaveLength(2)
    const milkItem = session.rounds[0]!.items.find((i) => i.nameEn === "Milk Coffee")!
    const blackItem = session.rounds[0]!.items.find((i) => i.nameEn === "Black Coffee")!
    expect(milkItem.id).toBeTruthy()
    expect(blackItem.id).toBeTruthy()

    // 1. Cancel ONLY Milk Coffee while still unconfirmed (`paid`) -> order stays open with recalculated total 25,000!
    const itemRes = await cancelD1GuestOrderItem(db, table.qrToken!, round.orderId, milkItem.id!)
    expect(itemRes).toEqual({ orderId: round.orderId, cancelledRound: false, remainingTotal: 25000 })

    session = await getD1TableSession(db, table.qrToken!)
    expect(session.unpaidTotal).toBe(25000)
    expect(session.rounds[0]!.items).toHaveLength(1)
    expect(session.rounds[0]!.total).toBe(25000)

    // 2. Cancel the LAST remaining item (Black Coffee) -> auto-cancels the whole round, logs guest audit, unlocks table!
    const lastRes = await cancelD1GuestOrderItem(db, table.qrToken!, round.orderId, blackItem.id!)
    expect(lastRes).toEqual({ orderId: round.orderId, cancelledRound: true, remainingTotal: 0 })
    expect((await getD1TableByQrToken(db, table.qrToken!))?.status).toBe("available")
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(table.id)

    // 3. Race guard: if staff clicks Confirm on that just-cancelled order, server rejects with 409 order_already_cancelled!
    await expect(confirmD1KitchenOrder(db, round.orderId)).rejects.toMatchObject({
      code: "order_already_cancelled",
      status: 409,
    })

    // 4. Once counter confirms a new round (`paid` -> `preparing`), guest CANNOT cancel either item or round (`409`)!
    await addD1CartItem(db, table.qrToken!, {
      menuItemId: blackCoffee.id,
      sizeId: blackCoffee.sizes[0]!.id,
      modifierIds: [],
      quantity: 1,
    })
    const round2 = await placeD1TableRound(db, table.qrToken!, crypto.randomUUID())
    const session2 = await getD1TableSession(db, table.qrToken!)
    const item2Id = session2.rounds[0]!.items[0]!.id!

    await confirmD1KitchenOrder(db, round2.orderId)

    await expect(
      cancelD1GuestOrderItem(db, table.qrToken!, round2.orderId, item2Id)
    ).rejects.toMatchObject({ code: "order_already_in_preparation", status: 409 })

    await expect(
      cancelD1GuestRound(db, table.qrToken!, round2.orderId)
    ).rejects.toMatchObject({ code: "order_already_in_preparation", status: 409 })
  })
})
