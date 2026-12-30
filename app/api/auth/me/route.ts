import type { NextRequest } from "next/server"
import { CF_SESSION_COOKIE_NAME, resolveStaffSession } from "@/lib/cloudflare/auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { handleAuthRouteError, jsonNoStore } from "@/lib/cloudflare/api-auth"

export async function GET(request: NextRequest) {
  try {
    const rawToken = request.cookies.get(CF_SESSION_COOKIE_NAME)?.value
    if (!rawToken) {
      return jsonNoStore({ user: null })
    }

    const { db, env } = await requireD1Database()
    const session = await resolveStaffSession(db, rawToken, {
      sessionPepper: env.AUTH_SESSION_PEPPER,
    })

    if (!session) {
      return jsonNoStore({ user: null })
    }

    return jsonNoStore({
      user: {
        id: session.userId,
        email: session.email,
        fullName: session.fullName,
        role: session.role,
        isActive: session.isActive,
      },
    })
  } catch (error) {
    return handleAuthRouteError(error)
  }
}
