import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import {
  D1MenuError,
  deleteD1MenuItem,
  getD1MenuItemById,
  updateD1MenuItem,
} from "@/lib/cloudflare/menu-d1"
import type { MenuIcon, MenuItemInput } from "@/lib/supabase/menu-data"

function parseMenuItemInput(body: Record<string, unknown> | null): MenuItemInput {
  return {
    categoryIds: Array.isArray(body?.categoryIds)
      ? body.categoryIds.filter((c): c is string => typeof c === "string")
      : [],
    nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
    nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
    descriptionVi: typeof body?.descriptionVi === "string" ? body.descriptionVi : "",
    descriptionEn: typeof body?.descriptionEn === "string" ? body.descriptionEn : "",
    basePrice: typeof body?.basePrice === "number" ? body.basePrice : Number(body?.basePrice ?? -1),
    icon: (typeof body?.icon === "string" ? body.icon : "coffee") as MenuIcon,
    isAvailable: Boolean(body?.isAvailable),
    isPopular: Boolean(body?.isPopular),
    imageUrl: typeof body?.imageUrl === "string" ? body.imageUrl : null,
    hasSizeOptions: Boolean(body?.hasSizeOptions),
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response
    const { id } = await context.params
    const item = await getD1MenuItemById(auth.db, id)
    if (!item) return jsonNoStore({ error: "Menu item not found" }, { status: 404 })
    return jsonNoStore({ item })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response
    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const item = await updateD1MenuItem(auth.db, id, parseMenuItemInput(body))
    return jsonNoStore({ item })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response
    const { id } = await context.params
    await deleteD1MenuItem(auth.db, id)
    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
