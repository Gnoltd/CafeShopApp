import { confirmD1KitchenOrder } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ db, params }) => {
    await confirmD1KitchenOrder(db, params.id)
    await notifyOpsHub({ topic: "kds", type: "order.confirmed" })
    return { ok: true }
  }
)
