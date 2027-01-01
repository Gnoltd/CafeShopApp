import {
  confirmD1CashPayment,
  confirmD1ConsolidatedOrderPayment,
} from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"

export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params, session }) => {
    const body = (await request.json().catch(() => null)) as
      | { status?: unknown; method?: unknown; mergeOrderIds?: unknown; amountReceived?: unknown }
      | null
    const method = (typeof body?.method === "string" ? body.method : "cash") as RealPaymentMethod
    const mergeOrderIds = Array.isArray(body?.mergeOrderIds)
      ? body.mergeOrderIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : []
    const amountReceived =
      typeof body?.amountReceived === "number" ? body.amountReceived : undefined
    const audit = {
      actorUserId: session.userId,
      actorName: session.fullName?.trim() || session.email,
      actorRole: session.role,
      amountReceived,
    }

    if (body?.status === "served") {
      const result = await confirmD1ConsolidatedOrderPayment(
        db,
        [params.id, ...mergeOrderIds],
        method,
        audit
      )
      await notifyOpsHub({ topic: "all", type: "order.settled" })
      return { ok: true, ...result }
    }

    await confirmD1CashPayment(db, params.id, audit)
    await notifyOpsHub({ topic: "all", type: "order.settled" })
    return { ok: true }
  }
)
