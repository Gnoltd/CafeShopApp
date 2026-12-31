import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import { withGuestQrRoute } from "@/lib/cloudflare/route-handler"
import {
  getD1TableByQrToken,
  incrementD1TableScanCountByQrToken,
} from "@/lib/cloudflare/table-session-d1"

export const GET = withGuestQrRoute({}, async ({ db, qrToken }) => {
  const table = await getD1TableByQrToken(db, qrToken)
  if (!table) {
    return jsonNoStore({ table: null }, { status: 404 })
  }
  return { table }
})

export const POST = withGuestQrRoute(
  { rateLimitScope: "scan" },
  async ({ db, qrToken }) => {
    // Security-critical: atomically authorizes via the unguessable QR token
    // and increments scan_count in ONE D1 round-trip (never trusts body.tableId).
    const table = await incrementD1TableScanCountByQrToken(db, qrToken)
    return { table }
  }
)
