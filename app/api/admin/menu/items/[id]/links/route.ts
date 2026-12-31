import {
  getD1MenuItemById,
  setD1ItemCategories,
  setD1ItemModifierGroups,
  setD1ItemSizes,
} from "@/lib/cloudflare/menu-d1"
import { parseMenuItemLinksInput } from "@/lib/cloudflare/menu-input"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const PUT = withStaffRoute<{ id: string }>(
  ["manager", "admin"],
  async ({ request, db, params }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const links = parseMenuItemLinksInput(body)

    if (links.categoryIds) {
      await setD1ItemCategories(db, params.id, links.categoryIds)
    }
    if (links.modifierGroupIds) {
      await setD1ItemModifierGroups(db, params.id, links.modifierGroupIds)
    }
    if (links.sizes) {
      await setD1ItemSizes(db, params.id, links.sizes)
    }

    const item = await getD1MenuItemById(db, params.id)
    return { ok: true, item }
  }
)
