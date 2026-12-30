import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1MenuError, updateD1ModifierGroup } from "@/lib/cloudflare/menu-d1"

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as
      | { nameVi?: unknown; nameEn?: unknown; priceDelta?: unknown }
      | null

    const modifierGroup = await updateD1ModifierGroup(auth.db, id, {
      nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
      nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
      priceDelta: typeof body?.priceDelta === "number" ? body.priceDelta : Number(body?.priceDelta ?? 0),
    })
    return jsonNoStore({ modifierGroup })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
