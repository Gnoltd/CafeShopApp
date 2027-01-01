import type { ResolvedStaffSession } from "@/lib/cloudflare/auth"
import type { SettlementInput } from "@/lib/cloudflare/kds-tables-d1"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"

/** Parses a Table Settlement request body; the signed-in staff member is always the actor. */
export async function readSettlementBody(
  request: Request,
  session: ResolvedStaffSession
): Promise<{ input: SettlementInput; mergeOrderIds: string[] }> {
  const body = (await request.json().catch(() => null)) as
    | { method?: unknown; amountReceived?: unknown; mergeOrderIds?: unknown }
    | null
  return {
    input: {
      method: (typeof body?.method === "string" ? body.method : "cash") as RealPaymentMethod,
      amountReceived: typeof body?.amountReceived === "number" ? body.amountReceived : undefined,
      actor: { userId: session.userId, name: session.fullName?.trim() || session.email, role: session.role },
    },
    mergeOrderIds: Array.isArray(body?.mergeOrderIds)
      ? body.mergeOrderIds.filter((id): id is string => typeof id === "string")
      : [],
  }
}
