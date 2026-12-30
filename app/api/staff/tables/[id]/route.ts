import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1KdsError, updateD1Table } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["staff", "manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as
      | { number?: unknown; locationVi?: unknown; locationEn?: unknown }
      | null

    const table = await updateD1Table(auth.db, id, {
      number: typeof body?.number === "string" ? body.number : undefined,
      locationVi: typeof body?.locationVi === "string" ? body.locationVi : undefined,
      locationEn: typeof body?.locationEn === "string" ? body.locationEn : undefined,
    })
    await notifyOpsHub({ topic: "tables", type: "table.updated" })
    return jsonNoStore({ table })
  } catch (error) {
    if (error instanceof D1KdsError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
