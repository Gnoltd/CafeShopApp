import type { NextRequest } from "next/server"
import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { D1TableSessionError, abandonD1TableSession } from "@/lib/cloudflare/table-session-d1"

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db } = await requireD1Database()
    const abandoned = await abandonD1TableSession(db, qrToken)
    if (abandoned) {
      await notifyOpsHub({ topic: "tables", type: "session.abandoned" })
    }
    return jsonNoStore({ abandoned })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
