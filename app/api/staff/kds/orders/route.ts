import { getD1KitchenOrders, getD1PendingPaymentOrders } from "@/lib/cloudflare/kds-tables-d1"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const GET = withStaffRoute(["staff", "manager", "admin"], async ({ db }) => {
  const [kitchenOrders, pendingPaymentOrders] = await Promise.all([
    getD1KitchenOrders(db),
    getD1PendingPaymentOrders(db),
  ])
  return { kitchenOrders, pendingPaymentOrders }
})
