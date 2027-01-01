import { describe, expect, it } from "vitest"
import { fromRealOrderType } from "./order-mapping"

// Seam: DB "dine_in" -> UI "dine-in" order type mapping (legacy pickup rows survive).

describe("order type mapping", () => {
  it("maps DB → UI", () => {
    expect(fromRealOrderType("dine_in")).toBe("dine-in")
    expect(fromRealOrderType("pickup")).toBe("pickup")
  })
})
