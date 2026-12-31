import { confirmD1TablePayment } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"

export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params }) => {
    const body = (await request.json().catch(() => null)) as { method?: unknown } | null
    const method = (typeof body?.method === "string" ? body.method : "cash") as RealPaymentMethod
    const settledCount = await confirmD1TablePayment(db, params.id, method)
    await notifyOpsHub({ topic: "all", type: "table.settled" })
    return { settledCount }
  }
)
