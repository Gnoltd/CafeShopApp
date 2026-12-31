import { createD1StaffMember, listD1StaffMembers } from "@/lib/cloudflare/auth"
import { withStaffRoute } from "@/lib/cloudflare/route-handler"
import type { StaffRole } from "@/lib/supabase/staff-data"

export const GET = withStaffRoute(["admin"], async ({ db }) => ({
  staff: await listD1StaffMembers(db),
}))

export const POST = withStaffRoute(
  ["admin"],
  async ({ request, db, env }) => {
    const body = (await request.json().catch(() => null)) as
      | { fullName?: unknown; email?: unknown; role?: unknown }
      | null
    return createD1StaffMember(
      db,
      {
        fullName: typeof body?.fullName === "string" ? body.fullName : "",
        email: typeof body?.email === "string" ? body.email : "",
        role: (typeof body?.role === "string" ? body.role : "") as StaffRole,
      },
      { passwordPepper: env.AUTH_PASSWORD_PEPPER }
    )
  },
  { successStatus: 201 }
)
