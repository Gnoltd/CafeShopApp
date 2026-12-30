import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { D1MenuError, updateD1ShopSettings } from "@/lib/cloudflare/menu-d1"

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["admin"])
    if (!auth.ok) return auth.response

    const body = (await request.json().catch(() => null)) as
      | { shopName?: unknown; address?: unknown; phone?: unknown; openingHours?: unknown }
      | null

    await updateD1ShopSettings(auth.db, {
      shopName: typeof body?.shopName === "string" ? body.shopName : "",
      address: typeof body?.address === "string" ? body.address : "",
      phone: typeof body?.phone === "string" ? body.phone : "",
      openingHours: typeof body?.openingHours === "string" ? body.openingHours : "",
    })

    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1MenuError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
