import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { abandonD1TableSession } from "@/lib/cloudflare/table-session-d1"

export const POST = withGuestQrRoute({ rateLimitScope: "abandon" }, async ({ db, qrToken }) => {
  const abandoned = await abandonD1TableSession(db, qrToken)
  if (abandoned) {
    await notifyOpsHub({ topic: "tables", type: "session.abandoned" })
  }
  return { abandoned }
})
