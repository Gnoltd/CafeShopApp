import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, regenerateD1TableQrToken } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const table = await regenerateD1TableQrToken(auth.db, id)
    await notifyOpsHub({ topic: "tables", type: "table.qr_rotated" })
    return jsonNoStore({ table })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
