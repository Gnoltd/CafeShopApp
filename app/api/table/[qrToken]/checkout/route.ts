import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { checkoutD1TableSessionCash } from "@/lib/cloudflare/table-session-d1"

export const POST = withGuestQrRoute(
  {
    rateLimitScope: "checkout",
    rateLimitError: "Too many bill requests. Please wait a moment.",
  },
  async ({ db, qrToken }) => {
    const result = await checkoutD1TableSessionCash(db, qrToken)
    await notifyOpsHub({ topic: "all", type: "bill.requested" })
    return result
  }
)
