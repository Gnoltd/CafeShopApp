import type { NextRequest } from "next/server"
import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { D1TableSessionError, checkoutD1TableSessionCash } from "@/lib/cloudflare/table-session-d1"

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db } = await requireD1Database()
    const result = await checkoutD1TableSessionCash(db, qrToken)
    await notifyOpsHub({ topic: "all", type: "bill.requested" })
    return jsonNoStore(result)
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
