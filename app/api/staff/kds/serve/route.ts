import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, markD1OrderItemsServed } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const body = (await request.json().catch(() => null)) as { orderIds?: unknown } | null
    const orderIds = Array.isArray(body?.orderIds)
      ? body.orderIds.filter((id): id is string => typeof id === "string")
      : []

    await markD1OrderItemsServed(auth.db, orderIds)
    await notifyOpsHub({ topic: "all", type: "kds.served" })
    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
