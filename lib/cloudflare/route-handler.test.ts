import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { createRealSqliteD1 } from "./d1-test-harness"
import { toDomainErrorResponse } from "./api-auth"
import { D1DomainError } from "./d1-error"
import {
  parseMenuItemInput,
  parseMenuItemLinksInput,
  parseModifierGroupInput,
} from "./menu-input"
import { withGuestQrRoute, withStaffRoute } from "./route-handler"
import { D1TableSessionError } from "./table-session-d1"
import { D1KdsError } from "./kds-tables-d1"
import { D1MenuError } from "./menu-d1"
import { CloudflareAuthError, createD1StaffMember, authenticateStaff, CF_SESSION_COOKIE_NAME } from "./auth"

const envState = vi.hoisted(() => ({
  db: null as D1Database | null,
  pepper: "test-pepper",
}))

vi.mock("@/lib/cloudflare/env", () => ({
  requireD1Database: async () => {
    if (!envState.db) throw new Error("DB unavailable")
    return {
      db: envState.db,
      env: { DB: envState.db, AUTH_SESSION_PEPPER: envState.pepper },
    }
  },
}))

describe("D1DomainError hierarchy & route-handler seam", () => {
  let close: () => void

  beforeEach(() => {
    const harness = createRealSqliteD1()
    envState.db = harness.db
    close = harness.close
  })

  afterEach(() => {
    close()
    envState.db = null
  })

  it("unifies all domain errors under D1DomainError while preserving subclass identity", () => {
    const errors = [
      new D1TableSessionError("empty_cart", "empty_cart", 400),
      new D1KdsError("invalid_status", "Bad status", 400),
      new D1MenuError("category_in_use", "In use", 409),
      new CloudflareAuthError("rate_limited", "Too many", 429, 42),
    ]

    for (const err of errors) {
      expect(err).toBeInstanceOf(D1DomainError)
    }

    const rateRes = toDomainErrorResponse(errors[3]!)
    expect(rateRes.status).toBe(429)
    expect(rateRes.headers.get("Retry-After")).toBe("42")
    expect(rateRes.headers.get("Cache-Control")).toBe("no-store")
  })

  it("parses Menu Item, Modifier Group, and Item Links payloads consistently", () => {
    expect(
      parseMenuItemInput({
        categoryIds: ["c1", 42, "c2"],
        nameVi: "Cà Phê",
        nameEn: "Coffee",
        basePrice: "35000",
        icon: "coffee",
        isAvailable: true,
        isPopular: false,
        imageUrl: "/images/menu/x.jpg",
        hasSizeOptions: 1,
      })
    ).toEqual({
      categoryIds: ["c1", "c2"],
      nameVi: "Cà Phê",
      nameEn: "Coffee",
      descriptionVi: "",
      descriptionEn: "",
      basePrice: 35000,
      icon: "coffee",
      isAvailable: true,
      isPopular: false,
      imageUrl: "/images/menu/x.jpg",
      hasSizeOptions: true,
    })

    expect(
      parseModifierGroupInput({
        nameVi: "Độ Ngọt",
        nameEn: "Sweetness",
        required: false,
        options: [{ id: "o1", nameVi: "50%", nameEn: "50%", priceDelta: "0" }],
      })
    ).toEqual({
      nameVi: "Độ Ngọt",
      nameEn: "Sweetness",
      priceDelta: 0,
      required: false,
      options: [{ id: "o1", nameVi: "50%", nameEn: "50%", priceDelta: 0 }],
    })

    expect(
      parseMenuItemLinksInput({
        categoryIds: ["c1", null],
        modifierGroupIds: ["g1"],
        sizes: [
          { name: "M", priceDelta: 0 },
          { name: "  ", priceDelta: 5000 },
          { name: "L", priceDelta: "8000" },
        ],
      })
    ).toEqual({
      categoryIds: ["c1"],
      modifierGroupIds: ["g1"],
      sizes: [
        { name: "M", priceDelta: 0 },
        { name: "L", priceDelta: 8000 },
      ],
    })
  })

  it("withStaffRoute enforces Role authorization, maps D1DomainError, and hides unexpected errors", async () => {
    const db = envState.db!
    const staff = await createD1StaffMember(db, {
      fullName: "Staff One",
      email: "staff1@phadincafe.vn",
      role: "staff",
    })
    const { token } = await authenticateStaff(db, "staff1@phadincafe.vn", staff.temporaryPassword, {
      sessionPepper: envState.pepper,
    })

    const adminOnlyHandler = withStaffRoute(["admin"], async () => {
      throw new D1MenuError("category_in_use", "In use", 409)
    })

    // Missing cookie -> 401
    const unauth = await adminOnlyHandler(new NextRequest("https://example.test/api/admin/x"))
    expect(unauth.status).toBe(401)
    expect(unauth.headers.get("Cache-Control")).toBe("no-store")

    // Wrong role (staff calling admin route) -> 403
    const forbidden = await adminOnlyHandler(
      new NextRequest("https://example.test/api/admin/x", {
        headers: { cookie: `${CF_SESSION_COOKIE_NAME}=${token}` },
      })
    )
    expect(forbidden.status).toBe(403)

    // Allowed role throwing D1DomainError -> mapped status + code
    const staffDomainErrHandler = withStaffRoute(["staff", "admin"], async () => {
      throw new D1KdsError("invalid_status", "Bad status", 400)
    })
    const mapped = await staffDomainErrHandler(
      new NextRequest("https://example.test/api/staff/x", {
        headers: { cookie: `${CF_SESSION_COOKIE_NAME}=${token}` },
      })
    )
    expect(mapped.status).toBe(400)
    expect(await mapped.json()).toEqual({ error: "Bad status", code: "invalid_status" })

    // Unexpected Error -> 500 without leaking internal message
    const staffCrashHandler = withStaffRoute(["staff"], async () => {
      throw new Error("secret sql stack")
    })
    const crashed = await staffCrashHandler(
      new NextRequest("https://example.test/api/staff/x", {
        headers: { cookie: `${CF_SESSION_COOKIE_NAME}=${token}` },
      })
    )
    expect(crashed.status).toBe(500)
    expect(await crashed.json()).toEqual({ error: "Internal server error" })
  })

  it("withGuestQrRoute enforces sliding-window rate limits with Retry-After and maps D1TableSessionError", async () => {
    const handler = withGuestQrRoute(
      { rateLimitScope: "abandon", rateLimitError: "Slow down", maxRequests: 2 },
      async ({ qrToken }) => {
        if (qrToken === "missing") {
          throw new D1TableSessionError("table_not_found", "table_not_found", 404)
        }
        return { ok: true, qrToken }
      }
    )

    const ctxOk = { params: Promise.resolve({ qrToken: "tok-1" }) }
    const r1 = await handler(
      new NextRequest("https://example.test/api/table/tok-1/abandon", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.55" },
      }),
      ctxOk
    )
    expect(r1.status).toBe(200)
    expect(await r1.json()).toEqual({ ok: true, qrToken: "tok-1" })

    const r2 = await handler(
      new NextRequest("https://example.test/api/table/tok-1/abandon", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.55" },
      }),
      ctxOk
    )
    expect(r2.status).toBe(200)

    // 3rd request hits maxRequests=2 -> 429 + Retry-After
    const r3 = await handler(
      new NextRequest("https://example.test/api/table/tok-1/abandon", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.55" },
      }),
      ctxOk
    )
    expect(r3.status).toBe(429)
    expect(Number(r3.headers.get("Retry-After"))).toBeGreaterThan(0)
    expect(await r3.json()).toEqual({ error: "Slow down", code: "rate_limited" })

    // Domain error maps cleanly to 404
    const rMissing = await handler(
      new NextRequest("https://example.test/api/table/missing/abandon", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.56" },
      }),
      { params: Promise.resolve({ qrToken: "missing" }) }
    )
    expect(rMissing.status).toBe(404)
  })
})
