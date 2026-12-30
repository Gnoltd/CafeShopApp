import type { NextRequest } from "next/server"
import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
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
    const body = (await request.json().catch(() => null)) as { tableId?: unknown } | null
    const { db } = await requireD1Database()

    let targetId = typeof body?.tableId === "string" ? body.tableId : ""
    if (!targetId) {
      const resolved = await getD1TableByQrToken(db, qrToken)
      if (!resolved) {
        return jsonNoStore({ error: "table_not_found", code: "table_not_found" }, { status: 404 })
      }
      targetId = resolved.id
    }

    const table = await incrementD1TableScanCount(db, targetId)
    return jsonNoStore({ table })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
