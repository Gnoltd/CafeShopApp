import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, recallD1LastCompletedOrder } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    await recallD1LastCompletedOrder(auth.db)
    await notifyOpsHub({ topic: "kds", type: "kds.recalled" })
    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
