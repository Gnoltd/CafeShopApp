import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import { getD1TableSession } from "@/lib/cloudflare/table-session-d1"

export const GET = withGuestQrRoute({}, async ({ db, qrToken }) => getD1TableSession(db, qrToken))
