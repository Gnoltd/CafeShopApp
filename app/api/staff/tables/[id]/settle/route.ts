import { settleD1Table } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import { readSettlementBody } from "@/lib/cloudflare/settlement-body"

/** Table Settlement of every unpaid Round of this Table. */
export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params, session }) => {
    const { input } = await readSettlementBody(request, session)
    const settledCount = await settleD1Table(db, params.id, input)
    await notifyOpsHub({ topic: "all", type: "table.settled" })
    return { settledCount }
  }
)
