import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { createD1ModifierGroup, D1MenuError, getD1ModifierGroups } from "@/lib/cloudflare/menu-d1"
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

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response
    const modifierGroups = await getD1ModifierGroups(auth.db)
    return jsonNoStore({ modifierGroups })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response

    const body = (await request.json().catch(() => null)) as
      | { nameVi?: unknown; nameEn?: unknown; priceDelta?: unknown; required?: unknown; options?: unknown }
      | null

    const modifierGroup = await createD1ModifierGroup(auth.db, {
      nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
      nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
      priceDelta: typeof body?.priceDelta === "number" ? body.priceDelta : Number(body?.priceDelta ?? 0),
      required: typeof body?.required === "boolean" ? body.required : undefined,
      options: parseOptions(body?.options),
    })
    return jsonNoStore({ modifierGroup }, { status: 201 })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
