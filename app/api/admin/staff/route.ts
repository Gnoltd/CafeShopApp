import type { NextRequest } from "next/server"
import { createD1StaffMember, listD1StaffMembers } from "@/lib/cloudflare/auth"
import { handleAuthRouteError, jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import type { StaffRole } from "@/lib/supabase/staff-data"

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["admin"])
    if (!auth.ok) return auth.response

    const staff = await listD1StaffMembers(auth.db)
    return jsonNoStore({ staff })
  } catch (error) {
    return handleAuthRouteError(error)
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["admin"])
    if (!auth.ok) return auth.response

    const body = (await request.json().catch(() => null)) as
      | { fullName?: unknown; email?: unknown; role?: unknown }
      | null

    const result = await createD1StaffMember(
      auth.db,
      {
        fullName: typeof body?.fullName === "string" ? body.fullName : "",
        email: typeof body?.email === "string" ? body.email : "",
        role: (typeof body?.role === "string" ? body.role : "") as StaffRole,
      },
      { passwordPepper: auth.env.AUTH_PASSWORD_PEPPER }
    )

    return jsonNoStore(result, { status: 201 })
  } catch (error) {
    return handleAuthRouteError(error)
  }
}
