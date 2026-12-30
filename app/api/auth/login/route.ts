import type { NextRequest } from "next/server"
import {
  CF_SESSION_COOKIE_NAME,
  authenticateStaff,
  getSessionCookieOptions,
} from "@/lib/cloudflare/auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getClientIp, handleAuthRouteError, jsonNoStore } from "@/lib/cloudflare/api-auth"

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as
      | { email?: unknown; password?: unknown }
      | null

    const email = typeof body?.email === "string" ? body.email : ""
    const password = typeof body?.password === "string" ? body.password : ""

    const { db, env } = await requireD1Database()
    const { token, session } = await authenticateStaff(db, email, password, {
      sessionPepper: env.AUTH_SESSION_PEPPER,
      passwordPepper: env.AUTH_PASSWORD_PEPPER,
      ipAddress: getClientIp(request),
      userAgent: request.headers.get("user-agent"),
    })

    const response = jsonNoStore({
      user: {
        id: session.userId,
        email: session.email,
        fullName: session.fullName,
        role: session.role,
      },
    })
    response.cookies.set(CF_SESSION_COOKIE_NAME, token, getSessionCookieOptions())
    return response
  } catch (error) {
    return handleAuthRouteError(error)
  }
}
