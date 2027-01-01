import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import {
  cancelD1GuestOrderItem,
  cancelD1GuestRound,
} from "@/lib/cloudflare/table-session-d1"

export const POST = withGuestQrRoute<{ qrToken: string; orderId: string }>(
  {
    rateLimitScope: "cancel",
    rateLimitError: "Too many cancellation attempts. Please wait a moment.",
  },
  async ({ request, params, qrToken, db }) => {
    const body = (await request.json().catch(() => null)) as { itemId?: unknown } | null
    const itemId = typeof body?.itemId === "string" && body.itemId.trim().length > 0 ? body.itemId : null

    const result = itemId
      ? await cancelD1GuestOrderItem(db, qrToken, params.orderId, itemId)
      : await cancelD1GuestRound(db, qrToken, params.orderId)

    await notifyOpsHub({
      topic: "all",
      type: result.cancelledRound ? "order.cancelled" : "order.updated",
    })
    return { ok: true, ...result }
  }
)
