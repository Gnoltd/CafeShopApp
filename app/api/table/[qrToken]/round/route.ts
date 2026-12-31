import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { placeD1TableRound } from "@/lib/cloudflare/table-session-d1"

export const POST = withGuestQrRoute(
  {
    rateLimitScope: "round",
    rateLimitError: "Too many order submissions. Please wait a moment.",
    successStatus: 201,
  },
  async ({ request, db, qrToken }) => {
    const body = (await request.json().catch(() => null)) as { submissionId?: unknown } | null
    const submissionId = typeof body?.submissionId === "string" ? body.submissionId : null

    const result = await placeD1TableRound(db, qrToken, submissionId)
    await notifyOpsHub({ topic: "all", type: "round.placed" })
    return result
  }
)
