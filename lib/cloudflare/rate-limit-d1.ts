import { sha256Hex } from "./auth"

const ROUND_LIMIT_MAX_REQUESTS = 20
const ROUND_LIMIT_WINDOW_MS = 60 * 1000

export type GuestRateLimitScope = "round" | "cart" | "checkout" | "abandon" | "scan" | "cancel"

const SCOPE_LIMITS: Record<GuestRateLimitScope, { maxRequests: number; windowMs: number }> = {
  round: { maxRequests: ROUND_LIMIT_MAX_REQUESTS, windowMs: ROUND_LIMIT_WINDOW_MS },
  cart: { maxRequests: 60, windowMs: 60 * 1000 },
  checkout: { maxRequests: 15, windowMs: 60 * 1000 },
  abandon: { maxRequests: 15, windowMs: 60 * 1000 },
  scan: { maxRequests: 30, windowMs: 60 * 1000 },
  cancel: { maxRequests: 10, windowMs: 60 * 1000 },
}

type RateRow = {
  attempts: number
  window_started_at: string
  locked_until: string | null
}

/**
 * Generalized D1-backed sliding-window rate limiter for guest QR endpoints
 * (works even on `*.workers.dev` before a Cloudflare Zone WAF rule is attached).
 * Reuses `auth_rate_limits` with distinct `<scope>:` key prefixes.
 */
export async function checkGuestEndpointRateLimit(
  db: D1Database,
  scope: GuestRateLimitScope,
  ipAddress: string | null,
  qrToken: string,
  options: { pepper?: string; nowMs?: number; maxRequests?: number; windowMs?: number } = {}
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const defaults = SCOPE_LIMITS[scope]
  const maxRequests = options.maxRequests ?? defaults.maxRequests
  const windowMs = options.windowMs ?? defaults.windowMs
  const nowMs = options.nowMs ?? Date.now()
  const keyHash = await sha256Hex(`${options.pepper ?? ""}:${scope}:${ipAddress ?? "unknown"}:${qrToken}`)
  const rateKey = `${scope}:${keyHash}`

  const existing = await db
    .prepare("SELECT attempts, window_started_at, locked_until FROM auth_rate_limits WHERE rate_key = ?")
    .bind(rateKey)
    .first<RateRow>()

  const windowStartMs = existing ? Date.parse(existing.window_started_at) : 0
  const inWindow =
    existing !== null &&
    Number.isFinite(windowStartMs) &&
    nowMs - windowStartMs < windowMs

  if (inWindow && existing.attempts >= maxRequests) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((windowStartMs + windowMs - nowMs) / 1000)
    )
    return { allowed: false, retryAfterSeconds }
  }

  const nextAttempts = inWindow ? existing.attempts + 1 : 1
  const nextWindowStart = inWindow ? existing.window_started_at : new Date(nowMs).toISOString()

  await db
    .prepare(
      `INSERT INTO auth_rate_limits (rate_key, attempts, window_started_at, locked_until)
       VALUES (?, ?, ?, NULL)
       ON CONFLICT (rate_key) DO UPDATE SET
         attempts = excluded.attempts,
         window_started_at = excluded.window_started_at,
         locked_until = NULL`
    )
    .bind(rateKey, nextAttempts, nextWindowStart)
    .run()

  return { allowed: true }
}

/**
 * Lightweight D1-backed sliding-window rate limiter for guest QR round
 * placements (works even on `*.workers.dev` before a Cloudflare Zone WAF rule
 * is attached). Reuses `auth_rate_limits` with a distinct `round:` key prefix.
 */
export async function checkGuestRoundRateLimit(
  db: D1Database,
  ipAddress: string | null,
  qrToken: string,
  options: { pepper?: string; nowMs?: number } = {}
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  return checkGuestEndpointRateLimit(db, "round", ipAddress, qrToken, options)
}
