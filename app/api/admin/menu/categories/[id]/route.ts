import { deleteD1Category, updateD1Category } from "@/lib/cloudflare/menu-d1"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

const MENU_ROLES = ["manager", "admin"] as const

export const PATCH = withStaffRoute<{ id: string }>(MENU_ROLES, async ({ request, db, params }) => {
  const body = (await request.json().catch(() => null)) as { nameVi?: unknown; nameEn?: unknown } | null
  await updateD1Category(db, params.id, {
    nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
    nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
  })
  return { ok: true }
})

export const DELETE = withStaffRoute<{ id: string }>(MENU_ROLES, async ({ db, params }) => {
  await deleteD1Category(db, params.id)
  return { ok: true }
})
