import type { NextRequest } from "next/server"
import { getClientIp, jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { checkGuestEndpointRateLimit } from "@/lib/cloudflare/rate-limit-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { D1TableSessionError, checkoutD1TableSessionCash } from "@/lib/cloudflare/table-session-d1"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db, env } = await requireD1Database()

    const rateCheck = await checkGuestEndpointRateLimit(
      db,
      "checkout",
      getClientIp(request),
      qrToken,
      { pepper: env.AUTH_SESSION_PEPPER }
    )
    if (!rateCheck.allowed) {
      const response = jsonNoStore(
        { error: "Too many bill requests. Please wait a moment.", code: "rate_limited" },
        { status: 429 }
      )
      response.headers.set("Retry-After", String(rateCheck.retryAfterSeconds))
      return response
    }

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
