import { describe, expect, it } from "vitest"
import { MENU_ITEM_IMAGE_MAX_BYTES, validateMenuItemImageFile } from "./menu-data"

describe("validateMenuItemImageFile", () => {
  it("accepts image files within the 5MB limit", () => {
    expect(validateMenuItemImageFile({ type: "image/png", size: 1024 })).toBeNull()
    expect(validateMenuItemImageFile({ type: "image/webp", size: MENU_ITEM_IMAGE_MAX_BYTES })).toBeNull()
  })

  it("rejects non-image types and files larger than 5MB", () => {
    expect(validateMenuItemImageFile({ type: "application/pdf", size: 1024 })).toBe("invalid_type")
    expect(validateMenuItemImageFile({ type: "image/jpeg", size: MENU_ITEM_IMAGE_MAX_BYTES + 1 })).toBe("too_large")
  })
})
