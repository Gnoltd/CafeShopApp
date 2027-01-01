import { settleD1Rounds } from "@/lib/cloudflare/kds-tables-d1"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import { readSettlementBody } from "@/lib/cloudflare/settlement-body"

/** Table Settlement of this Round, plus any `mergeOrderIds` of the same Table, as one bill. */
export const POST = withStaffRoute<{ id: string }>(
  ["staff", "manager", "admin"],
  async ({ request, db, params, session }) => {
    const { input, mergeOrderIds } = await readSettlementBody(request, session)
    const result = await settleD1Rounds(db, [params.id, ...mergeOrderIds], input)
    await notifyOpsHub({ topic: "all", type: "order.settled" })
    return { ok: true, ...result }
  }
)
