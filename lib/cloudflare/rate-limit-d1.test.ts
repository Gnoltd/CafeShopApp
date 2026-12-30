import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createRealSqliteD1 } from "./d1-test-harness"
import { checkGuestRoundRateLimit } from "./rate-limit-d1"

describe("checkGuestRoundRateLimit (D1)", () => {
  let db: D1Database
  let close: () => void

  beforeEach(() => {
    const harness = createRealSqliteD1()
    db = harness.db
    close = harness.close
  })

  afterEach(() => {
    close()
  })

  it("allows up to 20 round submissions per 60s window, blocks #21, and resets after window expiry", async () => {
    const baseMs = Date.UTC(2026, 11, 30, 14, 0, 0)

    for (let i = 0; i < 20; i++) {
      const res = await checkGuestRoundRateLimit(db, "203.0.113.9", "tok-1", {
        pepper: "p",
        nowMs: baseMs + i * 100,
      })
      expect(res).toEqual({ allowed: true })
    }

    const blocked = await checkGuestRoundRateLimit(db, "203.0.113.9", "tok-1", {
      pepper: "p",
      nowMs: baseMs + 5_000,
    })
    expect(blocked.allowed).toBe(false)
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(50)
    }

    // Different QR token or expired window is allowed.
    const otherToken = await checkGuestRoundRateLimit(db, "203.0.113.9", "tok-2", {
      pepper: "p",
      nowMs: baseMs + 5_000,
    })
    expect(otherToken).toEqual({ allowed: true })

    const afterWindow = await checkGuestRoundRateLimit(db, "203.0.113.9", "tok-1", {
      pepper: "p",
      nowMs: baseMs + 61_000,
    })
    expect(afterWindow).toEqual({ allowed: true })
  })
})
