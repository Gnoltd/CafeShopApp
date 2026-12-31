import { updateD1StaffMember } from "@/lib/cloudflare/auth"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import type { StaffRole } from "@/lib/supabase/staff-data"

export const PATCH = withStaffRoute<{ id: string }>(
  ["admin"],
  async ({ request, db, session, params }) => {
    const body = (await request.json().catch(() => null)) as
      | { fullName?: unknown; role?: unknown; isActive?: unknown }
      | null
    await updateD1StaffMember(db, session.userId, params.id, {
      fullName: typeof body?.fullName === "string" ? body.fullName : "",
      role: (typeof body?.role === "string" ? body.role : "") as StaffRole,
      isActive: Boolean(body?.isActive),
    })
    return { ok: true }
  }
)
