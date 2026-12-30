import type { NextRequest } from "next/server"
import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { D1TableSessionError, getD1TableSession } from "@/lib/cloudflare/table-session-d1"

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db } = await requireD1Database()
    const session = await getD1TableSession(db, qrToken)
    return jsonNoStore(session)
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
