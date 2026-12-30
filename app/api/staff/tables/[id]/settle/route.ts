import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, confirmD1TablePayment } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as { method?: unknown } | null
    const method = (typeof body?.method === "string" ? body.method : "cash") as RealPaymentMethod

    const settledCount = await confirmD1TablePayment(auth.db, id, method)
    await notifyOpsHub({ topic: "all", type: "table.settled" })
    return jsonNoStore({ settledCount })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
