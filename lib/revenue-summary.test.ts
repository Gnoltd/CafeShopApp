import { describe, expect, it } from "vitest"
import { rangeBounds, shopDayKey, summarizeRevenue } from "./revenue-summary"
import type { KdsOrderRow } from "@/lib/supabase/order-kds"

const order = (over: Partial<KdsOrderRow>): KdsOrderRow => ({
  id: "o",
  orderType: "dine-in",
  status: "completed" as KdsOrderRow["status"],
  paymentStatus: "paid",
  paymentMethod: "cash",
  createdAt: Date.parse("2026-12-30T03:00:00Z"),
  items: [{ id: "i", nameVi: "Cà phê", nameEn: "Coffee", quantity: 2, unitPrice: 25000, note: null, status: "served", sizeName: null, modifierNames: [] }],
  total: 50000,
  ...over,
})

describe("revenue summary", () => {
  it("buckets by shop-local day, including the 23:30 local edge", () => {
    // 2026-12-30T16:30Z is 23:30 on the 30th in Vietnam... and 17:30Z is the 31st.
    expect(shopDayKey(Date.parse("2026-12-30T16:30:00Z"))).toBe("2026-12-30")
    expect(shopDayKey(Date.parse("2026-12-30T17:30:00Z"))).toBe("2026-12-31")
  })

  it("builds whole-day bounds ending today", () => {
    const { fromIso, toIso, days } = rangeBounds("7d", Date.parse("2026-12-30T05:00:00Z"))
    expect(days).toHaveLength(7)
    expect(days.at(-1)).toBe("2026-12-30")
    expect(fromIso).toBe("2026-12-23T17:00:00.000Z")
    expect(toIso).toBe("2026-12-30T17:00:00.000Z")
  })

  it("splits totals by method and ranks items", () => {
    const s = summarizeRevenue(
      [order({ id: "a" }), order({ id: "b", paymentMethod: "qr", total: 30000 }), order({ id: "c", paymentMethod: null, total: 20000 })],
      ["2026-12-30"],
      "vi"
    )
    expect(s.total).toBe(100000)
    expect(s.byMethod).toEqual({ cash: 50000, qr: 30000, other: 20000 })
    expect(s.orderCount).toBe(3)
    expect(s.perDay[0].qr).toBe(30000)
    expect(s.topItems[0]).toEqual({ name: "Cà phê", quantity: 6, revenue: 150000 })
  })
})
