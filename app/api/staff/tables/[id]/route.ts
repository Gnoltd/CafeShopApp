import { updateD1Table } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"

export const PATCH = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params }) => {
    const body = (await request.json().catch(() => null)) as
      | { number?: unknown; locationVi?: unknown; locationEn?: unknown }
      | null
    const table = await updateD1Table(db, params.id, {
      number: typeof body?.number === "string" ? body.number : undefined,
      locationVi: typeof body?.locationVi === "string" ? body.locationVi : undefined,
      locationEn: typeof body?.locationEn === "string" ? body.locationEn : undefined,
    })
    await notifyOpsHub({ topic: "tables", type: "table.updated" })
    return { table }
  }
)
