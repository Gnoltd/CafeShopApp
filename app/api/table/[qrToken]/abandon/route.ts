import type { NextRequest } from "next/server"
import { getClientIp, jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { checkGuestEndpointRateLimit } from "@/lib/cloudflare/rate-limit-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { D1TableSessionError, abandonD1TableSession } from "@/lib/cloudflare/table-session-d1"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db, env } = await requireD1Database()

    const rateCheck = await checkGuestEndpointRateLimit(
      db,
      "abandon",
      getClientIp(request),
      qrToken,
      { pepper: env.AUTH_SESSION_PEPPER }
    )
    if (!rateCheck.allowed) {
      const response = jsonNoStore(
        { error: "Too many requests. Please wait a moment.", code: "rate_limited" },
        { status: 429 }
      )
      response.headers.set("Retry-After", String(rateCheck.retryAfterSeconds))
      return response
    }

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
