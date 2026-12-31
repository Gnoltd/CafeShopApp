import { createD1ModifierGroup, getD1ModifierGroups } from "@/lib/cloudflare/menu-d1"
import { parseModifierGroupInput } from "@/lib/cloudflare/menu-input"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

const MENU_ROLES = ["manager", "admin"] as const

export const GET = withStaffRoute(MENU_ROLES, async ({ db }) => ({
  modifierGroups: await getD1ModifierGroups(db),
}))

export const POST = withStaffRoute(
  MENU_ROLES,
  async ({ request, db }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const modifierGroup = await createD1ModifierGroup(db, parseModifierGroupInput(body))
    return { modifierGroup }
  },
  { successStatus: 201 }
)
