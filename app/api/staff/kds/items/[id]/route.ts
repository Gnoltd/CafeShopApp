import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, advanceD1OrderItemStatus } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import type { OrderItemStatus } from "@/lib/supabase/order-kds"

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as { status?: unknown } | null
    const status = (typeof body?.status === "string" ? body.status : "") as OrderItemStatus

    await advanceD1OrderItemStatus(auth.db, id, status)
    await notifyOpsHub({ topic: "all", type: "kds.item_updated" })
    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
