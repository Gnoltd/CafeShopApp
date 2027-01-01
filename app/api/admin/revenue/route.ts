import { getD1CancelledOrders, getD1PaidOrders } from "@/lib/cloudflare/kds-tables-d1"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const GET = withStaffRoute(["manager", "admin"], async ({ request, db }) => {
  const from = request.nextUrl.searchParams.get("from") ?? ""
  const to = request.nextUrl.searchParams.get("to") ?? ""
  const [orders, cancelledOrders] = await Promise.all([
    getD1PaidOrders(db, from, to),
    getD1CancelledOrders(db, from, to),
  ])
  return { orders, cancelledOrders }
})
