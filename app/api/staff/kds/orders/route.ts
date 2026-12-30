import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import {
  D1KdsError,
  getD1KitchenOrders,
  getD1PendingPaymentOrders,
} from "@/lib/cloudflare/kds-tables-d1"

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const [kitchenOrders, pendingPaymentOrders] = await Promise.all([
      getD1KitchenOrders(auth.db),
      getD1PendingPaymentOrders(auth.db),
    ])

    return jsonNoStore({ kitchenOrders, pendingPaymentOrders })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
