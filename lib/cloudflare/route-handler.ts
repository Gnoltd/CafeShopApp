import { NextResponse, type NextRequest } from "next/server"
import type { ResolvedStaffSession } from "@/lib/cloudflare/auth"
import {
  getClientIp,
  jsonNoStore,
  requireApiSession,
  toDomainErrorResponse,
} from "@/lib/cloudflare/api-auth"
import { requireD1Database, type AppCloudflareEnv } from "@/lib/cloudflare/env"
import {
  checkGuestEndpointRateLimit,
  type GuestRateLimitScope,
} from "@/lib/cloudflare/rate-limit-d1"
import type { StaffRole } from "@/lib/supabase/staff-data"

export type StaffRouteContext<TParams extends Record<string, string> = Record<string, string>> = {
  request: NextRequest
  params: TParams
  session: ResolvedStaffSession
  db: D1Database
  env: AppCloudflareEnv
}

export type GuestQrRouteContext<TParams extends { qrToken: string } = { qrToken: string }> = {
  request: NextRequest
  params: TParams
  qrToken: string
  db: D1Database
  env: AppCloudflareEnv
}

export type GuestQrRouteOptions = {
  rateLimitScope?: GuestRateLimitScope
  rateLimitError?: string
  maxRequests?: number
  successStatus?: number
}

/**
 * Deep route-handler harness for staff/manager/admin D1 routes.
 * Enforces Role session authorization, maps all `D1DomainError` subclasses
 * (with `Retry-After` & `Cache-Control: no-store`), and hides unexpected failures.
 */
export function withStaffRoute<TParams extends Record<string, string> = Record<string, string>>(
  allowedRoles: readonly StaffRole[],
  handler: (ctx: StaffRouteContext<TParams>) => Promise<NextResponse | unknown>,
  options: { successStatus?: number } = {}
) {
  return async (
    request: NextRequest,
    routeContext?: { params: Promise<TParams> }
  ): Promise<NextResponse> => {
    try {
      const auth = await requireApiSession(request, allowedRoles)
      if (!auth.ok) return auth.response

      const params = routeContext ? await routeContext.params : ({} as TParams)
      const result = await handler({
        request,
        params,
        session: auth.session,
        db: auth.db,
        env: auth.env,
      })

      if (result instanceof NextResponse) return result
      return jsonNoStore(result, options.successStatus ? { status: options.successStatus } : undefined)
    } catch (error) {
      return toDomainErrorResponse(error)
    }
  }
}

/**
 * Deep route-handler harness for guest QR Table Session routes.
 * Resolves `qrToken`, enforces optional D1 sliding-window rate limits with
 * `429 Retry-After`, and maps `D1DomainError` subclasses consistently.
 */
export function withGuestQrRoute<TParams extends { qrToken: string } = { qrToken: string }>(
  options: GuestQrRouteOptions,
  handler: (ctx: GuestQrRouteContext<TParams>) => Promise<NextResponse | unknown>
) {
  return async (
    request: NextRequest,
    routeContext: { params: Promise<TParams> }
  ): Promise<NextResponse> => {
    try {
      const params = await routeContext.params
      const { qrToken } = params
      const { db, env } = await requireD1Database()

      if (options.rateLimitScope) {
        const rateCheck = await checkGuestEndpointRateLimit(
          db,
          options.rateLimitScope,
          getClientIp(request),
          qrToken,
          {
            pepper: env.AUTH_SESSION_PEPPER,
            maxRequests: options.maxRequests,
          }
        )
        if (!rateCheck.allowed) {
          const response = jsonNoStore(
            {
              error: options.rateLimitError ?? "Too many requests. Please wait a moment.",
              code: "rate_limited",
            },
            { status: 429 }
          )
          response.headers.set("Retry-After", String(rateCheck.retryAfterSeconds))
          return response
        }
      }

      const result = await handler({ request, params, qrToken, db, env })
      if (result instanceof NextResponse) return result
      return jsonNoStore(result, options.successStatus ? { status: options.successStatus } : undefined)
    } catch (error) {
      return toDomainErrorResponse(error)
    }
  }
}
