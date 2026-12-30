import { sha256Hex } from "./auth"

const ROUND_LIMIT_MAX_REQUESTS = 20
const ROUND_LIMIT_WINDOW_MS = 60 * 1000

type RateRow = {
  attempts: number
  window_started_at: string
  locked_until: string | null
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
  const nowMs = options.nowMs ?? Date.now()
  const keyHash = await sha256Hex(`${options.pepper ?? ""}:round:${ipAddress ?? "unknown"}:${qrToken}`)
  const rateKey = `round:${keyHash}`

  const existing = await db
    .prepare("SELECT attempts, window_started_at, locked_until FROM auth_rate_limits WHERE rate_key = ?")
    .bind(rateKey)
    .first<RateRow>()

  const windowStartMs = existing ? Date.parse(existing.window_started_at) : 0
  const inWindow =
    existing !== null &&
    Number.isFinite(windowStartMs) &&
    nowMs - windowStartMs < ROUND_LIMIT_WINDOW_MS

  if (inWindow && existing.attempts >= ROUND_LIMIT_MAX_REQUESTS) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((windowStartMs + ROUND_LIMIT_WINDOW_MS - nowMs) / 1000)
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
