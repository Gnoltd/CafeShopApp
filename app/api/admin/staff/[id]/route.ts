import type { NextRequest } from "next/server"
import { updateD1StaffMember } from "@/lib/cloudflare/auth"
import { handleAuthRouteError, jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import type { StaffRole } from "@/lib/supabase/staff-data"

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiSession(request, ["admin"])
    if (!auth.ok) return auth.response

    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as
      | { fullName?: unknown; role?: unknown; isActive?: unknown }
      | null

    await updateD1StaffMember(auth.db, auth.session.userId, id, {
      fullName: typeof body?.fullName === "string" ? body.fullName : "",
      role: (typeof body?.role === "string" ? body.role : "") as StaffRole,
      isActive: Boolean(body?.isActive),
    })

    return jsonNoStore({ ok: true })
  } catch (error) {
    return handleAuthRouteError(error)
  }
}
