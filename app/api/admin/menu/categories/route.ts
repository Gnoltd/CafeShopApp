import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { createD1Category, D1MenuError, getD1Categories } from "@/lib/cloudflare/menu-d1"

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response
    const categories = await getD1Categories(auth.db)
    return jsonNoStore({ categories })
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
      | { nameVi?: unknown; nameEn?: unknown; sortOrder?: unknown }
      | null

    const category = await createD1Category(auth.db, {
      nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
      nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
      sortOrder: typeof body?.sortOrder === "number" ? body.sortOrder : 0,
    })
    return jsonNoStore({ category }, { status: 201 })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
