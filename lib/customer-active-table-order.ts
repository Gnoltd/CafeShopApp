import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { createApiTableSessionAdapter } from "@/lib/api/table-session-adapter"
import { clearGuestActiveTable } from "@/lib/guest-active-table"
import type { MenuItemSelection } from "@/lib/menu-selection-types"
import { createClient } from "@/lib/supabase/client"
import { createSupabaseTableSessionAdapter } from "@/lib/supabase/table-session-data"

export type ActiveTableAddOutcome = "added" | "rescan_required" | "fallback_navigate"

/**
 * Adds a configured MenuItemSelection (size, modifiers, note) to a remembered
 * guest table session from outside `/table/[qrToken]` (Home Best Sellers,
 * public `/menu` preview, or `/menu/[itemId]`).
 */
export async function addSelectionToActiveTable(
  qrToken: string,
  selection: MenuItemSelection
): Promise<ActiveTableAddOutcome> {
  const port = isCloudflareD1Backend()
    ? createApiTableSessionAdapter()
    : createSupabaseTableSessionAdapter(createClient())

  try {
    await port.addCartItem(qrToken, {
      menuItemId: selection.menuItemId,
      sizeId: selection.sizeId,
      modifierIds: selection.modifierIds,
      note: selection.note ?? null,
      quantity: selection.quantity ?? 1,
    })
    return "added"
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : ""
    if (msg.includes("table_not_found") || msg.includes("table_is_cleaning")) {
      clearGuestActiveTable(qrToken)
      return "rescan_required"
    }
    return "fallback_navigate"
  }
}
