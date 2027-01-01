import { beforeEach, describe, expect, it, vi } from "vitest"
import { getGuestActiveTable, saveGuestActiveTable } from "@/lib/guest-active-table"
import { HttpApiError } from "@/lib/api/http-client"
import { addSelectionToActiveTable } from "./customer-active-table-order"

// Seam: adding a configured selection to the remembered Guest Active Table from outside /table/[qrToken],
// with the Cloudflare TableSessionPort adapter stubbed at its boundary (errors are HttpApiError(code)).

const addCartItem = vi.hoisted(() => vi.fn())
vi.mock("@/lib/backend-mode", () => ({ isCloudflareD1Backend: () => true }))
vi.mock("@/lib/api/table-session-adapter", () => ({ createApiTableSessionAdapter: () => ({ addCartItem }) }))
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }))

beforeEach(() => {
  window.localStorage.clear()
  addCartItem.mockReset()
  saveGuestActiveTable({ number: "5", qrToken: "tok" })
})

describe("addSelectionToActiveTable", () => {
  it("sends size, modifiers, note and quantity (defaults: note null, quantity 1)", async () => {
    addCartItem.mockResolvedValue(undefined)
    expect(await addSelectionToActiveTable("tok", { menuItemId: "m1", sizeId: "L", modifierIds: ["x"] })).toBe("added")
    expect(addCartItem).toHaveBeenCalledWith("tok", { menuItemId: "m1", sizeId: "L", modifierIds: ["x"], note: null, quantity: 1 })
    await addSelectionToActiveTable("tok", { menuItemId: "m1", sizeId: null, modifierIds: [], note: "ít đá", quantity: 3 })
    expect(addCartItem).toHaveBeenLastCalledWith("tok", expect.objectContaining({ note: "ít đá", quantity: 3 }))
    expect(getGuestActiveTable()).toEqual({ number: "5", qrToken: "tok" })
  })

  it("forgets the remembered Table and asks for a rescan when the token no longer exists", async () => {
    addCartItem.mockRejectedValue(new HttpApiError("table_not_found", 404, "table_not_found"))
    expect(await addSelectionToActiveTable("tok", { menuItemId: "m1", sizeId: null, modifierIds: [] })).toBe("rescan_required")
    expect(getGuestActiveTable()).toBeNull()
  })

  it("keeps the remembered Table and falls back to navigation on any other error", async () => {
    addCartItem.mockRejectedValue(new HttpApiError("menu_item_unavailable", 409, "menu_item_unavailable"))
    expect(await addSelectionToActiveTable("tok", { menuItemId: "m1", sizeId: null, modifierIds: [] })).toBe("fallback_navigate")
    addCartItem.mockRejectedValue("not an Error")
    expect(await addSelectionToActiveTable("tok", { menuItemId: "m1", sizeId: null, modifierIds: [] })).toBe("fallback_navigate")
    expect(getGuestActiveTable()).toEqual({ number: "5", qrToken: "tok" })
  })
})
