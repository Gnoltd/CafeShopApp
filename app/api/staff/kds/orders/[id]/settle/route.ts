import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import {
  D1KdsError,
  confirmD1CashPayment,
  confirmD1ConsolidatedOrderPayment,
} from "@/lib/cloudflare/kds-tables-d1"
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
    const body = (await request.json().catch(() => null)) as
      | { status?: unknown; method?: unknown; mergeOrderIds?: unknown }
      | null
    const method = (typeof body?.method === "string" ? body.method : "cash") as RealPaymentMethod
    const mergeOrderIds = Array.isArray(body?.mergeOrderIds)
      ? body.mergeOrderIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : []

    if (body?.status === "served") {
      const result = await confirmD1ConsolidatedOrderPayment(auth.db, [id, ...mergeOrderIds], method)
      await notifyOpsHub({ topic: "all", type: "order.settled" })
      return jsonNoStore({ ok: true, ...result })
    }

    await confirmD1CashPayment(auth.db, id)
    await notifyOpsHub({ topic: "all", type: "order.settled" })
    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
