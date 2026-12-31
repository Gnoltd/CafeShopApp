import {
  createD1Table,
  getD1ActiveSessionTableIds,
  getD1TablesWithQrTokens,
} from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

const STAFF_ROLES = ["staff", "manager", "admin"] as const

export const GET = withStaffRoute(STAFF_ROLES, async ({ db }) => {
  const [tables, activeSessionTableIds] = await Promise.all([
    getD1TablesWithQrTokens(db),
    getD1ActiveSessionTableIds(db),
  ])
  return { tables, activeSessionTableIds }
})

export const POST = withStaffRoute(
  STAFF_ROLES,
  async ({ request, db }) => {
    const body = (await request.json().catch(() => null)) as
      | { number?: unknown; locationVi?: unknown; locationEn?: unknown }
      | null
    const table = await createD1Table(db, {
      number: typeof body?.number === "string" ? body.number : "",
      locationVi: typeof body?.locationVi === "string" ? body.locationVi : "",
      locationEn: typeof body?.locationEn === "string" ? body.locationEn : "",
    })
    await notifyOpsHub({ topic: "tables", type: "table.created" })
    return { table }
  },
  { successStatus: 201 }
)
