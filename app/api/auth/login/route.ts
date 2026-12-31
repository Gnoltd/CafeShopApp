import type { NextRequest } from "next/server"
import {
  CF_SESSION_COOKIE_NAME,
  authenticateStaff,
  getSessionCookieOptions,
} from "@/lib/cloudflare/auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getClientIp, handleAuthRouteError, jsonNoStore } from "@/lib/cloudflare/api-auth"
import {
  TURNSTILE_LOGIN_ACTION,
  isTurnstileEnforced,
  verifyTurnstileToken,
} from "@/lib/cloudflare/turnstile"

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as
      | {
          email?: unknown
          password?: unknown
          turnstileToken?: unknown
          "cf-turnstile-response"?: unknown
        }
      | null

    const email = typeof body?.email === "string" ? body.email : ""
    const password = typeof body?.password === "string" ? body.password : ""
    const turnstileToken = body?.turnstileToken ?? body?.["cf-turnstile-response"]

    const { db, env } = await requireD1Database()
    const clientIp = getClientIp(request)

    const turnstileSecret = env.TURNSTILE_SECRET ?? process.env.TURNSTILE_SECRET
    const turnstileSiteKey =
      env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
    const turnstileHostnames = env.TURNSTILE_HOSTNAMES ?? process.env.TURNSTILE_HOSTNAMES

    // Verify Cloudflare Turnstile BEFORE running PBKDF2 or touching D1 rate limits
    // so bots cannot burn Worker CPU or D1 write quota.
    if (isTurnstileEnforced({ secret: turnstileSecret, siteKey: turnstileSiteKey })) {
      const verification = await verifyTurnstileToken({
        token: turnstileToken,
        secret: turnstileSecret,
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: turnstileHostnames,
        remoteIp: clientIp,
        allowDummyTestMetadata: process.env.NODE_ENV !== "production",
      })
      if (!verification.ok) {
        return jsonNoStore(
          {
            error: "Bot verification failed. Please complete the check and try again.",
            code: "turnstile_failed",
          },
          { status: 403 }
        )
      }
    }

    const { token, session } = await authenticateStaff(db, email, password, {
      sessionPepper: env.AUTH_SESSION_PEPPER,
      passwordPepper: env.AUTH_PASSWORD_PEPPER,
      ipAddress: clientIp,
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
