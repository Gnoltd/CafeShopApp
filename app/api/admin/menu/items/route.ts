import { createD1MenuItem, getD1MenuItems } from "@/lib/cloudflare/menu-d1"
import { parseMenuItemInput } from "@/lib/cloudflare/menu-input"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

const MENU_ROLES = ["manager", "admin"] as const

export const GET = withStaffRoute(MENU_ROLES, async ({ db }) => ({
  items: await getD1MenuItems(db),
}))

export const POST = withStaffRoute(
  MENU_ROLES,
  async ({ request, db }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const item = await createD1MenuItem(db, parseMenuItemInput(body))
    return { item }
  },
  { successStatus: 201 }
)
