import type { KdsOrderRow } from "@/lib/supabase/order-kds"

export type RevenueRange = "today" | "7d" | "30d"
export type RevenueMethod = "cash" | "qr" | "other"

const SHOP_TZ = "Asia/Ho_Chi_Minh"
const DAY_MS = 86_400_000
const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: SHOP_TZ, year: "numeric", month: "2-digit", day: "2-digit" })

/** YYYY-MM-DD in the shop's timezone. */
export function shopDayKey(time: number): string {
  return dayKeyFormatter.format(new Date(time))
}

/** [from, to) ISO bounds covering whole shop-local days ending today. */
export function rangeBounds(range: RevenueRange, now: number): { fromIso: string; toIso: string; days: string[] } {
  const count = range === "today" ? 1 : range === "7d" ? 7 : 30
  // Vietnam has no DST, so a fixed +07:00 offset is exact.
  const todayStart = Date.parse(`${shopDayKey(now)}T00:00:00+07:00`)
  const from = todayStart - (count - 1) * DAY_MS
  const days = Array.from({ length: count }, (_, i) => shopDayKey(from + i * DAY_MS))
  return { fromIso: new Date(from).toISOString(), toIso: new Date(todayStart + DAY_MS).toISOString(), days }
}

export function methodOf(order: Pick<KdsOrderRow, "paymentMethod">): RevenueMethod {
  return order.paymentMethod === "cash" ? "cash" : order.paymentMethod === "qr" ? "qr" : "other"
}

export function summarizeRevenue(orders: KdsOrderRow[], days: string[], locale: string) {
  const byMethod: Record<RevenueMethod, number> = { cash: 0, qr: 0, other: 0 }
  const perDay = new Map(days.map((day) => [day, { day, cash: 0, qr: 0, other: 0, total: 0 }]))
  const items = new Map<string, { name: string; quantity: number; revenue: number }>()
  let total = 0
  for (const order of orders) {
    const method = methodOf(order)
    byMethod[method] += order.total
    total += order.total
    const bucket = perDay.get(shopDayKey(order.paidAt ?? order.createdAt))
    if (bucket) {
      bucket[method] += order.total
      bucket.total += order.total
    }
    for (const item of order.items) {
      const name = locale === "vi" ? item.nameVi : item.nameEn
      const entry = items.get(name) ?? { name, quantity: 0, revenue: 0 }
      entry.quantity += item.quantity
      entry.revenue += (item.unitPrice ?? 0) * item.quantity
      items.set(name, entry)
    }
  }
  return {
    total,
    byMethod,
    orderCount: orders.length,
    average: orders.length === 0 ? 0 : total / orders.length,
    perDay: [...perDay.values()],
    topItems: [...items.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue).slice(0, 5),
  }
}
