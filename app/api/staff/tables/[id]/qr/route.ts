import { regenerateD1TableQrToken } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ db, params }) => {
    const table = await regenerateD1TableQrToken(db, params.id)
    await notifyOpsHub({ topic: "tables", type: "table.qr_rotated" })
    return { table }
  }
)
