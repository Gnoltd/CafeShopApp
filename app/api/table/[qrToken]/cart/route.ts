import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import {
  addD1CartItem,
  removeD1CartItem,
  updateD1CartItemQuantityDelta,
} from "@/lib/cloudflare/table-session-d1"

const CART_RATE_LIMIT = {
  rateLimitScope: "cart" as const,
  rateLimitError: "Too many cart updates. Please wait a moment.",
}

export const POST = withGuestQrRoute(
  { ...CART_RATE_LIMIT, successStatus: 201 },
  async ({ request, db, qrToken }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const id = await addD1CartItem(db, qrToken, {
      menuItemId: typeof body?.menuItemId === "string" ? body.menuItemId : "",
      sizeId: typeof body?.sizeId === "string" ? body.sizeId : null,
      modifierIds: Array.isArray(body?.modifierIds)
        ? body.modifierIds.filter((m): m is string => typeof m === "string")
        : [],
      note: typeof body?.note === "string" ? body.note : null,
      quantity: typeof body?.quantity === "number" ? body.quantity : 1,
    })
    await notifyOpsHub({ topic: "tables", type: "cart.item_added" })
    return { id }
  }
)

export const PATCH = withGuestQrRoute(CART_RATE_LIMIT, async ({ request, db, qrToken }) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const cartItemId = typeof body?.cartItemId === "string" ? body.cartItemId : ""
  const delta = typeof body?.delta === "number" ? body.delta : 0
  const expectedVersion =
    typeof body?.expectedVersion === "number" ? body.expectedVersion : null

  return updateD1CartItemQuantityDelta(db, qrToken, cartItemId, delta, expectedVersion)
})

export const DELETE = withGuestQrRoute(CART_RATE_LIMIT, async ({ request, db, qrToken }) => {
  const cartItemId = request.nextUrl.searchParams.get("cartItemId") ?? ""
  await removeD1CartItem(db, qrToken, cartItemId)
  return { ok: true }
})
