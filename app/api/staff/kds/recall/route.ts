import { recallD1LastCompletedOrder } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const POST = withStaffRoute(["staff", "manager", "admin"], async ({ db }) => {
  await recallD1LastCompletedOrder(db)
  await notifyOpsHub({ topic: "kds", type: "kds.recalled" })
  return { ok: true }
})
