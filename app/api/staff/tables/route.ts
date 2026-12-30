import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import {
  D1KdsError,
  createD1Table,
  getD1ActiveSessionTableIds,
  getD1TablesWithQrTokens,
} from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const [tables, activeSessionTableIds] = await Promise.all([
      getD1TablesWithQrTokens(auth.db),
      getD1ActiveSessionTableIds(auth.db),
    ])
    return jsonNoStore({ tables, activeSessionTableIds })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const body = (await request.json().catch(() => null)) as
      | { number?: unknown; locationVi?: unknown; locationEn?: unknown }
      | null

    const table = await createD1Table(auth.db, {
      number: typeof body?.number === "string" ? body.number : "",
      locationVi: typeof body?.locationVi === "string" ? body.locationVi : "",
      locationEn: typeof body?.locationEn === "string" ? body.locationEn : "",
    })
    await notifyOpsHub({ topic: "tables", type: "table.created" })
    return jsonNoStore({ table }, { status: 201 })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
