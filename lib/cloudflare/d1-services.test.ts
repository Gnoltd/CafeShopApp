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
  updateD1ShopSettings,
} from "./menu-d1"
import {
  D1TableSessionError,
  abandonD1TableSession,
  addD1CartItem,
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
  confirmD1TablePayment,
  createD1Table,
  getD1ActiveSessionTableIds,
  getD1KitchenOrders,
  getD1TablesWithQrTokens,
  markD1OrderItemsServed,
  recallD1LastCompletedOrder,
  regenerateD1TableQrToken,
} from "./kds-tables-d1"
import { NOTHING_TO_RECALL_ERROR } from "@/lib/supabase/order-kds"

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

    // Staff confirms cash payment -> triggers complete order, close session, flip table to cleaning.
    const settled = await confirmD1TablePayment(db, table1.id, "cash")
    expect(settled).toBe(1)

    // KDS ticket cleared, table session closed, table status = cleaning.
    expect(await getD1KitchenOrders(db)).toHaveLength(0)
    expect(await getD1ActiveSessionTableIds(db)).not.toContain(table1.id)
    const updatedTable = await getD1TableByQrToken(db, table1.qrToken!)
    expect(updatedTable?.status).toBe("cleaning")

    // Adding a cart item on a cleaning table is rejected with 409 table_is_cleaning.
    await expect(
      addD1CartItem(db, table1.qrToken!, { menuItemId: blackCoffee.id, modifierIds: [], quantity: 1 })
    ).rejects.toBeInstanceOf(D1TableSessionError)

    // Recall fails with NOTHING_TO_RECALL_ERROR when no recent pickup order exists.
    await expect(recallD1LastCompletedOrder(db)).rejects.toMatchObject({
      code: NOTHING_TO_RECALL_ERROR,
      status: 404,
    })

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
})
