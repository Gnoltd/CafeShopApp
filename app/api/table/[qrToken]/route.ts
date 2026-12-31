import type { NextRequest } from "next/server"
import { getClientIp, jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { checkGuestEndpointRateLimit } from "@/lib/cloudflare/rate-limit-d1"
import {
  D1TableSessionError,
  getD1TableByQrToken,
  incrementD1TableScanCount,
} from "@/lib/cloudflare/table-session-d1"

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db } = await requireD1Database()
    const table = await getD1TableByQrToken(db, qrToken)
    if (!table) {
      return jsonNoStore({ table: null }, { status: 404 })
    }
    return jsonNoStore({ table })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const { db, env } = await requireD1Database()

    const rateCheck = await checkGuestEndpointRateLimit(
      db,
      "scan",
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

    // Security-critical: always authorize the target table via the unguessable
    // QR token in the URL path — never trust a client-supplied `body.tableId`
    // override (prevents IDOR scan-count tampering & table-status probing).
    const resolved = await getD1TableByQrToken(db, qrToken)
    if (!resolved) {
      return jsonNoStore({ error: "table_not_found", code: "table_not_found" }, { status: 404 })
    }

    const table = await incrementD1TableScanCount(db, resolved.id)
    return jsonNoStore({ table })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
