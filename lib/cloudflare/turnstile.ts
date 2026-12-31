export const TURNSTILE_LOGIN_ACTION = "login"
export const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const TURNSTILE_TIMEOUT_MS = 10_000
const TURNSTILE_MAX_TOKEN_LENGTH = 2048

// Cloudflare's officially documented always-pass dummy secret for local non-production testing.
const CLOUDFLARE_DUMMY_ALWAYS_PASS_SECRET = "1x0000000000000000000000000000000AA"

export type TurnstileVerifyResult =
  | { ok: true; hostname: string; action?: string }
  | { ok: false; reason: string; errorCodes?: string[] }

type SiteverifyApiResponse = {
  success?: boolean
  hostname?: string
  action?: string
  "error-codes"?: string[]
}

export function parseExpectedTurnstileHostnames(raw?: string | null): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((hostname) => hostname.trim().toLowerCase())
      .filter(Boolean)
  )
}

/**
 * Turnstile is enforced fail-closed whenever either the backend secret or the
 * frontend sitekey is configured, preventing accidental silent bypass if only
 * one side was wired.
 */
export function isTurnstileEnforced(options: {
  secret?: string | null
  siteKey?: string | null
  forceEnforce?: boolean
}): boolean {
  if (options.forceEnforce) return true
  const hasSecret = typeof options.secret === "string" && options.secret.trim().length > 0
  const hasSiteKey = typeof options.siteKey === "string" && options.siteKey.trim().length > 0
  return hasSecret || hasSiteKey
}

/**
 * Canonical server-side Cloudflare Turnstile Siteverify check.
 * Always fails closed (returns `{ ok: false }`) on missing/oversized tokens,
 * missing configuration, network/timeout errors, non-2xx responses, invalid JSON,
 * action mismatch, or hostname mismatch.
 */
export async function verifyTurnstileToken(params: {
  token: unknown
  secret?: string | null
  expectedAction: string
  expectedHostnamesRaw?: string | null
  remoteIp?: string | null
  fetchImpl?: typeof fetch
  allowDummyTestMetadata?: boolean
}): Promise<TurnstileVerifyResult> {
  const secret = typeof params.secret === "string" ? params.secret.trim() : ""
  const expectedHostnames = parseExpectedTurnstileHostnames(params.expectedHostnamesRaw)

  if (!secret || expectedHostnames.size === 0) {
    return { ok: false, reason: "misconfigured" }
  }

  if (
    typeof params.token !== "string" ||
    params.token.length === 0 ||
    params.token.length > TURNSTILE_MAX_TOKEN_LENGTH
  ) {
    return { ok: false, reason: "missing_or_invalid_token" }
  }

  const form = new URLSearchParams({
    secret,
    response: params.token,
  })
  if (params.remoteIp) {
    form.set("remoteip", params.remoteIp)
  }

  const fetchFn = params.fetchImpl ?? fetch
  let result: SiteverifyApiResponse
  try {
    const response = await fetchFn(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
      body: form,
    })
    if (!response.ok) {
      return { ok: false, reason: `siteverify_http_${response.status}` }
    }
    result = (await response.json()) as SiteverifyApiResponse
  } catch {
    return { ok: false, reason: "siteverify_unreachable" }
  }

  if (result?.success !== true) {
    return {
      ok: false,
      reason: "verification_rejected",
      errorCodes: Array.isArray(result?.["error-codes"]) ? result["error-codes"] : undefined,
    }
  }

  const returnedHostname = typeof result.hostname === "string" ? result.hostname.trim().toLowerCase() : ""
  const returnedAction = typeof result.action === "string" ? result.action : ""

  // Cloudflare's official dummy test secret returns hostname="example.com" & action=""
  // during non-production local testing. Production & all real secrets always enforce
  // strict action + hostname matching.
  const isLocalDummySecret =
    params.allowDummyTestMetadata === true &&
    process.env.NODE_ENV !== "production" &&
    secret === CLOUDFLARE_DUMMY_ALWAYS_PASS_SECRET &&
    returnedHostname === "example.com" &&
    returnedAction === ""

  if (!isLocalDummySecret) {
    if (returnedAction !== params.expectedAction) {
      return { ok: false, reason: "action_mismatch" }
    }
    if (!expectedHostnames.has(returnedHostname)) {
      return { ok: false, reason: "hostname_mismatch" }
    }
  }

  return { ok: true, hostname: returnedHostname, action: returnedAction }
}
