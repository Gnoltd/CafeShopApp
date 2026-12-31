import { markD1OrderItemsServed } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const POST = withStaffRoute(["staff", "manager", "admin"], async ({ request, db }) => {
  const body = (await request.json().catch(() => null)) as { orderIds?: unknown } | null
  const orderIds = Array.isArray(body?.orderIds)
    ? body.orderIds.filter((id): id is string => typeof id === "string")
    : []

  await markD1OrderItemsServed(db, orderIds)
  await notifyOpsHub({ topic: "all", type: "kds.served" })
  return { ok: true }
})
