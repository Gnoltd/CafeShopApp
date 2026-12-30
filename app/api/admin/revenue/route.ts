import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, getD1PaidOrders } from "@/lib/cloudflare/kds-tables-d1"

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response

    const from = request.nextUrl.searchParams.get("from") ?? ""
    const to = request.nextUrl.searchParams.get("to") ?? ""
    const orders = await getD1PaidOrders(auth.db, from, to)
    return jsonNoStore({ orders })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
