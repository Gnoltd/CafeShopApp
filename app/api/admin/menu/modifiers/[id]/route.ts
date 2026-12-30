import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1MenuError, updateD1ModifierGroup } from "@/lib/cloudflare/menu-d1"
import type { ModifierOptionInput } from "@/lib/supabase/menu-data"

function parseOptions(raw: unknown): ModifierOptionInput[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.map((item) => {
    const obj = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
    return {
      id: typeof obj.id === "string" ? obj.id : undefined,
      nameVi: typeof obj.nameVi === "string" ? obj.nameVi : "",
      nameEn: typeof obj.nameEn === "string" ? obj.nameEn : "",
      priceDelta: typeof obj.priceDelta === "number" ? obj.priceDelta : Number(obj.priceDelta ?? 0),
    }
  })
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as
      | { nameVi?: unknown; nameEn?: unknown; priceDelta?: unknown; required?: unknown; options?: unknown }
      | null

    const modifierGroup = await updateD1ModifierGroup(auth.db, id, {
      nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
      nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
      priceDelta: typeof body?.priceDelta === "number" ? body.priceDelta : Number(body?.priceDelta ?? 0),
      required: typeof body?.required === "boolean" ? body.required : undefined,
      options: parseOptions(body?.options),
    })
    return jsonNoStore({ modifierGroup })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
