import { describe, expect, it } from "vitest"
import { fromRealOrderType, toRealOrderType } from "./order-mapping"

// Seam: UI "dine-in" ↔ DB "dine_in" order type mapping (legacy pickup rows must survive both ways).

describe("order type mapping", () => {
  it("maps UI → DB", () => {
    expect(toRealOrderType("dine-in")).toBe("dine_in")
    expect(toRealOrderType("pickup")).toBe("pickup")
  })
  it("maps DB → UI", () => {
    expect(fromRealOrderType("dine_in")).toBe("dine-in")
    expect(fromRealOrderType("pickup")).toBe("pickup")
  })
})
