import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import {
  deleteD1MenuItem,
  getD1MenuItemById,
  updateD1MenuItem,
} from "@/lib/cloudflare/menu-d1"
import { parseMenuItemInput } from "@/lib/cloudflare/menu-input"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

const MENU_ROLES = ["manager", "admin"] as const

export const GET = withStaffRoute<{ id: string }>(MENU_ROLES, async ({ db, params }) => {
  const item = await getD1MenuItemById(db, params.id)
  if (!item) return jsonNoStore({ error: "Menu item not found" }, { status: 404 })
  return { item }
})

export const PATCH = withStaffRoute<{ id: string }>(MENU_ROLES, async ({ request, db, params }) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const item = await updateD1MenuItem(db, params.id, parseMenuItemInput(body))
  return { item }
})

export const DELETE = withStaffRoute<{ id: string }>(MENU_ROLES, async ({ db, params }) => {
  await deleteD1MenuItem(db, params.id)
  return { ok: true }
})
