import { describe, expect, it, vi } from "vitest"
import {
  TURNSTILE_LOGIN_ACTION,
  isTurnstileEnforced,
  parseExpectedTurnstileHostnames,
  verifyTurnstileToken,
} from "./turnstile"

describe("Cloudflare Turnstile server-side verification", () => {
  it("parses hostname allowlists cleanly and enforces fail-closed when either side is configured", () => {
    expect(
      Array.from(parseExpectedTurnstileHostnames(" app.phadincafe.workers.dev , Staging.PhaDinCafe.workers.dev "))
    ).toEqual(["app.phadincafe.workers.dev", "staging.phadincafe.workers.dev"])

    expect(isTurnstileEnforced({ secret: "", siteKey: "" })).toBe(false)
    expect(isTurnstileEnforced({ secret: "sec", siteKey: "" })).toBe(true)
    expect(isTurnstileEnforced({ secret: "", siteKey: "site" })).toBe(true)
  })

  it("accepts a valid siteverify response with matching action and allowlisted hostname", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          action: TURNSTILE_LOGIN_ACTION,
          hostname: "app.phadincafe.workers.dev",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const res = await verifyTurnstileToken({
      token: "valid-token-123",
      secret: "live-secret-xyz",
      expectedAction: TURNSTILE_LOGIN_ACTION,
      expectedHostnamesRaw: "app.phadincafe.workers.dev",
      remoteIp: "203.0.113.10",
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(res).toEqual({ ok: true, hostname: "app.phadincafe.workers.dev", action: "login" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("fails closed on missing/oversized token, wrong action, wrong hostname, HTTP 5xx, or network error", async () => {
    const fetchMock = vi.fn()

    // Missing token never calls upstream
    expect(
      await verifyTurnstileToken({
        token: "",
        secret: "live-secret",
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: "app.phadincafe.workers.dev",
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: "missing_or_invalid_token" })
    expect(fetchMock).not.toHaveBeenCalled()

    // Oversized token (>2048 chars)
    expect(
      await verifyTurnstileToken({
        token: "a".repeat(2049),
        secret: "live-secret",
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: "app.phadincafe.workers.dev",
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: "missing_or_invalid_token" })

    // Action mismatch (e.g. token minted on another form)
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          action: "contact",
          hostname: "app.phadincafe.workers.dev",
        }),
        { status: 200 }
      )
    )
    expect(
      await verifyTurnstileToken({
        token: "tok",
        secret: "live-secret",
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: "app.phadincafe.workers.dev",
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: "action_mismatch" })

    // Hostname mismatch (e.g. localhost token replayed against production)
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          action: "login",
          hostname: "localhost",
        }),
        { status: 200 }
      )
    )
    expect(
      await verifyTurnstileToken({
        token: "tok",
        secret: "live-secret",
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: "app.phadincafe.workers.dev",
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: "hostname_mismatch" })

    // Upstream 500 -> fail closed
    fetchMock.mockResolvedValueOnce(new Response("upstream error", { status: 500 }))
    expect(
      await verifyTurnstileToken({
        token: "tok",
        secret: "live-secret",
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: "app.phadincafe.workers.dev",
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: "siteverify_http_500" })

    // Network failure -> fail closed
    fetchMock.mockRejectedValueOnce(new Error("timeout"))
    expect(
      await verifyTurnstileToken({
        token: "tok",
        secret: "live-secret",
        expectedAction: TURNSTILE_LOGIN_ACTION,
        expectedHostnamesRaw: "app.phadincafe.workers.dev",
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: "siteverify_unreachable" })
  })
})
