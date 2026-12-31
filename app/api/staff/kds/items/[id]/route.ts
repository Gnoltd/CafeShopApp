import { advanceD1OrderItemStatus } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import type { OrderItemStatus } from "@/lib/supabase/order-kds"

export const PATCH = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params }) => {
    const body = (await request.json().catch(() => null)) as { status?: unknown } | null
    const status = (typeof body?.status === "string" ? body.status : "") as OrderItemStatus

    await advanceD1OrderItemStatus(db, params.id, status)
    await notifyOpsHub({ topic: "all", type: "kds.item_updated" })
    return { ok: true }
  }
)
