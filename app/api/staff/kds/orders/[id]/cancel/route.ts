import { cancelD1Order } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params, session }) => {
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null
    const reason = typeof body?.reason === "string" ? body.reason : ""
    const result = await cancelD1Order(db, params.id, {
      actorUserId: session.userId,
      actorName: session.fullName?.trim() || session.email,
      actorRole: session.role,
      reason,
    })
    await notifyOpsHub({ topic: "all", type: "order.cancelled" })
    return { ok: true, ...result }
  }
)
