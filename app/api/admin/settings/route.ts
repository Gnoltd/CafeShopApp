import { updateD1ShopSettings } from "@/lib/cloudflare/menu-d1"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const PATCH = withStaffRoute(["admin"], async ({ request, db }) => {
  const body = (await request.json().catch(() => null)) as
    | { shopName?: unknown; address?: unknown; phone?: unknown; openingHours?: unknown }
    | null

  await updateD1ShopSettings(db, {
    shopName: typeof body?.shopName === "string" ? body.shopName : "",
    address: typeof body?.address === "string" ? body.address : "",
    phone: typeof body?.phone === "string" ? body.phone : "",
    openingHours: typeof body?.openingHours === "string" ? body.openingHours : "",
  })
  return { ok: true }
})
