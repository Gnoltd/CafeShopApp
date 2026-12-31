import { updateD1ModifierGroup } from "@/lib/cloudflare/menu-d1"
import { parseModifierGroupInput } from "@/lib/cloudflare/menu-input"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const PATCH = withStaffRoute<{ id: string }>(
  ["manager", "admin"],
  async ({ request, db, params }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const modifierGroup = await updateD1ModifierGroup(db, params.id, parseModifierGroupInput(body))
    return { modifierGroup }
  }
)
