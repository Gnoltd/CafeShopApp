import { describe, expect, it } from "vitest"
import { formatDateVN, formatNumber, formatOrderId, formatPhoneVN, formatVND, formatWeekdayShort, parseIsoDateLocal } from "./format"

// Seam: the Vietnamese formatting helpers every price, receipt and CSV uses.

describe("formatVND / formatNumber", () => {
  it.each([
    [0, "0đ"],
    [35000, "35.000đ"],
    [1500000, "1.500.000đ"],
    [39999.6, "40.000đ"],
    [-20000, "-20.000đ"],
  ])("formatVND(%d) = %s", (n, s) => expect(formatVND(n)).toBe(s))

  it("groups with dots", () => expect(formatNumber(1234567)).toBe("1.234.567"))
})

describe("formatDateVN / parseIsoDateLocal / formatWeekdayShort", () => {
  it("pads DD/MM/YYYY", () => expect(formatDateVN(new Date(2025, 0, 5))).toBe("05/01/2025"))
  it("parses YYYY-MM-DD as the local calendar day (no UTC shift)", () => {
    const d = parseIsoDateLocal("2026-12-31")
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 31, 0])
  })
  it("names the weekday per locale", () => {
    expect(formatWeekdayShort("2027-01-01", "en")).toBe("Fri")
    expect(formatWeekdayShort("2027-01-01", "vi")).toMatch(/6/)
  })
})

describe("formatOrderId", () => {
  it("shows the first 8 chars upper-cased", () => expect(formatOrderId("a1b2c3d4-e5f6")).toBe("A1B2C3D4"))
})

describe("formatPhoneVN", () => {
  it.each([
    ["0912345678", "0912 345 678"],
    ["0912.345.678", "0912 345 678"],
    ["+84912345678", "+84 912 345 678"],
    ["84 912 345 678", "+84 912 345 678"],
    ["0912", "0912"],
  ])("%s → %s", (raw, out) => expect(formatPhoneVN(raw)).toBe(out))
})
