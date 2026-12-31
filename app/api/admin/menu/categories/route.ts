import { createD1Category, getD1Categories } from "@/lib/cloudflare/menu-d1"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

const MENU_ROLES = ["manager", "admin"] as const

export const GET = withStaffRoute(MENU_ROLES, async ({ db }) => ({
  categories: await getD1Categories(db),
}))

export const POST = withStaffRoute(
  MENU_ROLES,
  async ({ request, db }) => {
    const body = (await request.json().catch(() => null)) as
      | { nameVi?: unknown; nameEn?: unknown; sortOrder?: unknown }
      | null
    const category = await createD1Category(db, {
      nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
      nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
      sortOrder: typeof body?.sortOrder === "number" ? body.sortOrder : 0,
    })
    return { category }
  },
  { successStatus: 201 }
)
