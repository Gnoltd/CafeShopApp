import { NextResponse, type NextRequest } from "next/server"
import {
  CF_SESSION_COOKIE_NAME,
  resolveStaffSession,
  type ResolvedStaffSession,
} from "@/lib/cloudflare/auth"
import { isD1DomainError } from "@/lib/cloudflare/d1-error"
import { requireD1Database, type AppCloudflareEnv } from "@/lib/cloudflare/env"
import type { StaffRole } from "@/lib/supabase/staff-data"

export function getClientIp(request: NextRequest): string | null {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    null
  )
}

export function jsonNoStore(body: unknown, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(body, init)
  response.headers.set("Cache-Control", "no-store")
  return response
}

export function toDomainErrorResponse(error: unknown): NextResponse {
  if (isD1DomainError(error)) {
    const headers: Record<string, string> = { "Cache-Control": "no-store" }
    if (error.retryAfterSeconds !== undefined) {
      headers["Retry-After"] = String(error.retryAfterSeconds)
    }
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers }
    )
  }
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  )
}

export function handleAuthRouteError(error: unknown): NextResponse {
  return toDomainErrorResponse(error)
}

export async function requireApiSession(
  request: NextRequest,
  allowedRoles: readonly StaffRole[]
): Promise<
  | { ok: true; session: ResolvedStaffSession; db: D1Database; env: AppCloudflareEnv }
  | { ok: false; response: NextResponse }
> {
  const { db, env } = await requireD1Database()
  const rawToken = request.cookies.get(CF_SESSION_COOKIE_NAME)?.value
  const session = await resolveStaffSession(db, rawToken, {
    sessionPepper: env.AUTH_SESSION_PEPPER,
  })

  if (!session) {
    return {
      ok: false,
      response: jsonNoStore({ error: "Unauthorized" }, { status: 401 }),
    }
  }

  if (!session.isActive || !allowedRoles.includes(session.role as StaffRole)) {
    return {
      ok: false,
      response: jsonNoStore({ error: "Forbidden" }, { status: 403 }),
    }
  }

  return { ok: true, session, db, env }
}
