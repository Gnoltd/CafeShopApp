import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import {
  D1MenuError,
  setD1ItemCategories,
  setD1ItemModifierGroups,
  setD1ItemSizes,
} from "@/lib/cloudflare/menu-d1"
import type { MenuItemSizeInput } from "@/lib/supabase/menu-data"

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as {
      categoryIds?: unknown
      modifierGroupIds?: unknown
      sizes?: unknown
    } | null

    if (Array.isArray(body?.categoryIds)) {
      await setD1ItemCategories(
        auth.db,
        id,
        body.categoryIds.filter((c): c is string => typeof c === "string")
      )
    }

    if (Array.isArray(body?.modifierGroupIds)) {
      await setD1ItemModifierGroups(
        auth.db,
        id,
        body.modifierGroupIds.filter((g): g is string => typeof g === "string")
      )
    }

    if (Array.isArray(body?.sizes)) {
      const parsedSizes: MenuItemSizeInput[] = body.sizes
        .filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null)
        .map((s) => ({
          name: typeof s.name === "string" ? s.name : "",
          priceDelta: typeof s.priceDelta === "number" ? s.priceDelta : Number(s.priceDelta ?? 0),
        }))
        .filter((s) => s.name.trim().length > 0 && Number.isFinite(s.priceDelta))
      await setD1ItemSizes(auth.db, id, parsedSizes)
    }

    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
