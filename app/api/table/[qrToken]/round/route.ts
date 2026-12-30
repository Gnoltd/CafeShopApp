import type { NextRequest } from "next/server"
import { getClientIp, jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { checkGuestRoundRateLimit } from "@/lib/cloudflare/rate-limit-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { D1TableSessionError, placeD1TableRound } from "@/lib/cloudflare/table-session-d1"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const body = (await request.json().catch(() => null)) as { submissionId?: unknown } | null
    const submissionId = typeof body?.submissionId === "string" ? body.submissionId : null

    const { db, env } = await requireD1Database()
    const rateCheck = await checkGuestRoundRateLimit(db, getClientIp(request), qrToken, {
      pepper: env.AUTH_SESSION_PEPPER,
    })
    if (!rateCheck.allowed) {
      const response = jsonNoStore(
        { error: "Too many order submissions. Please wait a moment.", code: "rate_limited" },
        { status: 429 }
      )
      response.headers.set("Retry-After", String(rateCheck.retryAfterSeconds))
      return response
    }

    const result = await placeD1TableRound(db, qrToken, submissionId)
    await notifyOpsHub({ topic: "all", type: "round.placed" })
    return jsonNoStore(result, { status: 201 })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
