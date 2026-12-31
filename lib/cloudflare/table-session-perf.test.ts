import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createRealSqliteD1 } from "./d1-test-harness"
import { getD1PublicMenuData } from "./menu-d1"
import { getD1TablesWithQrTokens } from "./kds-tables-d1"
import {
  addD1CartItem,
  computeValidatedCartUnitPrice,
  incrementD1TableScanCountByQrToken,
  removeD1CartItem,
  updateD1CartItemQuantityDelta,
} from "./table-session-d1"

function wrapWithRoundTripCounter(db: D1Database) {
  let roundTrips = 0
  const proxy = {
    prepare(sql: string) {
      const stmt = db.prepare(sql)
      const wrapStmt = (s: D1PreparedStatement): D1PreparedStatement =>
        ({
          ...s,
          bind(...params: unknown[]) {
            return wrapStmt(s.bind(...params))
          },
          async first<T = unknown>() {
            roundTrips += 1
            return s.first<T>()
          },
          async all<T = unknown>() {
            roundTrips += 1
            return s.all<T>()
          },
          async run() {
            roundTrips += 1
            return s.run()
          },
        }) as unknown as D1PreparedStatement
      return wrapStmt(stmt)
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      roundTrips += 1
      return db.batch<T>(statements)
    },
  }
  return {
    db: proxy as unknown as D1Database,
    reset: () => {
      roundTrips = 0
    },
    getCount: () => roundTrips,
  }
}

describe("Batched D1 Table Session hot path & pure pricing rules", () => {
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

  it("computeValidatedCartUnitPrice validates modifier limits and calculates exact server unit price", () => {
    expect(
      computeValidatedCartUnitPrice({
        basePrice: 25000,
        sizeDelta: 8000,
        requestedModifierIds: ["m1", "m2"],
        matchedModifiers: [
          { id: "m1", price_delta: 5000, modifier_group_id: "g1", max_selections: 2 },
          { id: "m2", price_delta: 3000, modifier_group_id: "g1", max_selections: 2 },
        ],
      })
    ).toBe(41000)

    // Exceeding group max_selections throws 400 too_many_modifiers_for_group
    expect(() =>
      computeValidatedCartUnitPrice({
        basePrice: 25000,
        sizeDelta: 0,
        requestedModifierIds: ["m1", "m2"],
        matchedModifiers: [
          { id: "m1", price_delta: 0, modifier_group_id: "g1", max_selections: 1 },
          { id: "m2", price_delta: 0, modifier_group_id: "g1", max_selections: 1 },
        ],
      })
    ).toThrow("too_many_modifiers_for_group")

    // Missing modifier throws 400 invalid_modifier_for_menu_item
    expect(() =>
      computeValidatedCartUnitPrice({
        basePrice: 25000,
        sizeDelta: 0,
        requestedModifierIds: ["m1", "m-missing"],
        matchedModifiers: [
          { id: "m1", price_delta: 0, modifier_group_id: "g1", max_selections: 1 },
        ],
      })
    ).toThrow("invalid_modifier_for_menu_item")
  })

  it("incrementD1TableScanCountByQrToken atomically increments in 1 D1 round-trip and hides qrToken", async () => {
    const tables = await getD1TablesWithQrTokens(db)
    const table1 = tables[0]!
    const tracked = wrapWithRoundTripCounter(db)

    const updated = await incrementD1TableScanCountByQrToken(tracked.db, table1.qrToken!)
    expect(updated.id).toBe(table1.id)
    expect(updated.scanCount).toBe(1)
    expect(updated.qrToken).toBeUndefined()
    expect(tracked.getCount()).toBe(1)

    await expect(incrementD1TableScanCountByQrToken(tracked.db, "unknown-qr")).rejects.toMatchObject({
      code: "table_not_found",
      status: 404,
    })
  })

  it("addD1CartItem batches pre-write reads and cuts D1 round-trips on active sessions, plus single-JOIN patch/delete", async () => {
    const catalog = await getD1PublicMenuData(db)
    const blackCoffee = catalog.items.find((i) => i.nameEn === "Black Coffee")!
    const sizeL = blackCoffee.sizes.find((s) => s.name === "L")!
    const sweetnessOpt = blackCoffee.modifierGroups.find((g) => g.nameEn === "Sweetness")!.options[1]!
    const tables = await getD1TablesWithQrTokens(db)
    const qrToken = tables[0]!.qrToken!

    // Prime an active session first
    const firstId = await addD1CartItem(db, qrToken, {
      menuItemId: blackCoffee.id,
      sizeId: sizeL.id,
      modifierIds: [sweetnessOpt.id],
      note: "first",
      quantity: 1,
    })

    // Adding a second distinct item to an existing session must take <= 3 D1 round-trips (batched reads + check/insert)
    const tracked = wrapWithRoundTripCounter(db)
    const secondId = await addD1CartItem(tracked.db, qrToken, {
      menuItemId: blackCoffee.id,
      sizeId: sizeL.id,
      modifierIds: [sweetnessOpt.id],
      note: "second",
      quantity: 2,
    })
    expect(secondId).not.toBe(firstId)
    expect(tracked.getCount()).toBeLessThanOrEqual(3)

    // Updating quantity delta takes 2 round-trips (1 JOIN read + 1 conditional UPDATE), not 3
    tracked.reset()
    await updateD1CartItemQuantityDelta(tracked.db, qrToken, secondId, 1, 0)
    expect(tracked.getCount()).toBeLessThanOrEqual(2)

    // Removing item takes 2 round-trips (1 JOIN read + 1 DELETE), not 3
    tracked.reset()
    await removeD1CartItem(tracked.db, qrToken, secondId)
    expect(tracked.getCount()).toBeLessThanOrEqual(2)
  })
})
