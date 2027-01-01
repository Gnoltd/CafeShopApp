import { describe, expect, it } from "vitest"
import { isStaleCartItemError } from "./table-session-data"

describe("isStaleCartItemError", () => {
  it("detects both Error instances and PostgREST error objects", () => {
    expect(isStaleCartItemError(new Error("stale_cart_item"))).toBe(true)
    expect(isStaleCartItemError({ code: "P0001", message: "stale_cart_item" })).toBe(true)
    expect(isStaleCartItemError(new Error("cart_item_not_found"))).toBe(false)
    expect(isStaleCartItemError(null)).toBe(false)
  })
})
