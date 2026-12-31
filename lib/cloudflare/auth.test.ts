import { describe, expect, it } from "vitest"
import {
  CloudflareAuthError,
  authenticateStaff,
  createD1StaffMember,
  generateTemporaryPassword,
  hashPassword,
  listD1StaffMembers,
  resolveStaffSession,
  revokeSessionByToken,
  timingSafeEqualBytes,
  updateD1StaffMember,
  verifyPassword,
} from "./auth"

type ProfileRecord = {
  id: string
  email: string
  full_name: string | null
  phone: string | null
  role: string
  is_active: number
  created_at: string
}

type CredentialRecord = {
  user_id: string
  password_hash: string
  password_salt: string
  password_iterations: number
  must_change_password: number
}

type SessionRecord = {
  token_hash: string
  user_id: string
  expires_at: string
  revoked_at: string | null
  ip_hash: string | null
  user_agent: string | null
}

type RateLimitRecord = {
  rate_key: string
  attempts: number
  window_started_at: string
  locked_until: string | null
}

/**
 * Lightweight in-memory D1 mock supporting the exact SQL statements issued by `lib/cloudflare/auth.ts`.
 */
function createMockD1() {
  const profiles = new Map<string, ProfileRecord>()
  const credentials = new Map<string, CredentialRecord>()
  const sessions = new Map<string, SessionRecord>()
  const rateLimits = new Map<string, RateLimitRecord>()

  function execute(sql: string, params: unknown[]) {
    const normalized = sql.replace(/\s+/g, " ").trim()

    if (normalized.startsWith("SELECT rate_key, attempts, window_started_at, locked_until FROM auth_rate_limits")) {
      const row = rateLimits.get(String(params[0])) ?? null
      return { first: row, results: row ? [row] : [] }
    }

    if (normalized.startsWith("INSERT INTO auth_rate_limits")) {
      const [rate_key, attempts, window_started_at, locked_until] = params
      rateLimits.set(String(rate_key), {
        rate_key: String(rate_key),
        attempts: Number(attempts),
        window_started_at: String(window_started_at),
        locked_until: locked_until === null ? null : String(locked_until),
      })
      return { first: null, results: [] }
    }

    if (normalized.startsWith("DELETE FROM auth_rate_limits")) {
      rateLimits.delete(String(params[0]))
      return { first: null, results: [] }
    }

    if (normalized.startsWith("SELECT p.id, p.email, p.full_name, p.role, p.is_active, c.password_hash")) {
      const targetEmail = String(params[0]).toLowerCase()
      for (const p of profiles.values()) {
        if (p.email.toLowerCase() === targetEmail) {
          const c = credentials.get(p.id)
          if (c) {
            const row = { ...p, ...c }
            return { first: row, results: [row] }
          }
        }
      }
      return { first: null, results: [] }
    }

    if (normalized.startsWith("INSERT INTO staff_sessions")) {
      const [token_hash, user_id, expires_at, ip_hash, user_agent] = params
      sessions.set(String(token_hash), {
        token_hash: String(token_hash),
        user_id: String(user_id),
        expires_at: String(expires_at),
        revoked_at: null,
        ip_hash: ip_hash === null ? null : String(ip_hash),
        user_agent: user_agent === null ? null : String(user_agent),
      })
      return { first: null, results: [] }
    }

    if (normalized.startsWith("SELECT s.user_id, p.email, p.full_name, p.role, p.is_active, s.expires_at, s.revoked_at")) {
      const s = sessions.get(String(params[0]))
      if (!s) return { first: null, results: [] }
      const p = profiles.get(s.user_id)
      if (!p) return { first: null, results: [] }
      const row = {
        user_id: s.user_id,
        email: p.email,
        full_name: p.full_name,
        role: p.role,
        is_active: p.is_active,
        expires_at: s.expires_at,
        revoked_at: s.revoked_at,
      }
      return { first: row, results: [row] }
    }

    if (normalized.startsWith("UPDATE staff_sessions SET revoked_at") && normalized.includes("WHERE token_hash = ?")) {
      const s = sessions.get(String(params[0]))
      if (s) s.revoked_at = new Date().toISOString()
      return { first: null, results: [] }
    }

    if (normalized.startsWith("UPDATE staff_sessions SET revoked_at") && normalized.includes("WHERE user_id = ?")) {
      const uid = String(params[0])
      for (const s of sessions.values()) {
        if (s.user_id === uid && s.revoked_at === null) {
          s.revoked_at = new Date().toISOString()
        }
      }
      return { first: null, results: [] }
    }

    if (normalized.startsWith("SELECT id, full_name, phone, role, is_active, email FROM profiles")) {
      const rows = Array.from(profiles.values()).filter((p) => p.role !== "customer")
      return { first: rows[0] ?? null, results: rows }
    }

    if (normalized.startsWith("SELECT id FROM profiles WHERE lower(email) = ?")) {
      const email = String(params[0]).toLowerCase()
      const found = Array.from(profiles.values()).find((p) => p.email.toLowerCase() === email)
      return { first: found ? { id: found.id } : null, results: found ? [{ id: found.id }] : [] }
    }

    if (normalized.startsWith("SELECT id FROM profiles WHERE id = ? AND role <> 'customer'")) {
      const found = profiles.get(String(params[0]))
      const match = found && found.role !== "customer" ? { id: found.id } : null
      return { first: match, results: match ? [match] : [] }
    }

    if (normalized.startsWith("INSERT INTO profiles")) {
      const [id, email, full_name, role] = params
      profiles.set(String(id), {
        id: String(id),
        email: String(email),
        full_name: String(full_name),
        phone: null,
        role: String(role),
        is_active: 1,
        created_at: new Date().toISOString(),
      })
      return { first: null, results: [] }
    }

    if (normalized.startsWith("INSERT INTO staff_credentials")) {
      const [user_id, password_hash, password_salt, password_iterations] = params
      credentials.set(String(user_id), {
        user_id: String(user_id),
        password_hash: String(password_hash),
        password_salt: String(password_salt),
        password_iterations: Number(password_iterations),
        must_change_password: 1,
      })
      return { first: null, results: [] }
    }

    if (normalized.startsWith("UPDATE profiles SET full_name = ?, role = ?, is_active = ? WHERE id = ?")) {
      const [full_name, role, is_active, id] = params
      const existing = profiles.get(String(id))
      if (existing) {
        existing.full_name = String(full_name)
        existing.role = String(role)
        existing.is_active = Number(is_active)
      }
      return { first: null, results: [] }
    }

    throw new Error(`Unhandled mock D1 SQL: ${normalized}`)
  }

  function makeStatement(sql: string, params: unknown[] = []) {
    return {
      __sql: sql,
      __params: params,
      bind(...nextParams: unknown[]) {
        return makeStatement(sql, nextParams)
      },
      async first<T = unknown>() {
        return execute(sql, params).first as T | null
      },
      async all<T = unknown>() {
        return { results: execute(sql, params).results as T[] }
      },
      async run() {
        execute(sql, params)
        return { success: true }
      },
    }
  }

  const db = {
    prepare(sql: string) {
      return makeStatement(sql)
    },
    async batch(statements: Array<{ __sql: string; __params: unknown[] }>) {
      return statements.map((stmt) => ({
        results: execute(stmt.__sql, stmt.__params).results,
        success: true,
      }))
    },
  }

  return { db: db as unknown as D1Database, profiles, credentials, sessions, rateLimits }
}

describe("Cloudflare D1 Auth (Web Crypto PBKDF2 + Sessions)", () => {
  it("hashes and verifies passwords with pepper sensitivity and constant-time equality", async () => {
    const hashed = await hashPassword("MyStr0ng!Pass", "pepper-1", 50_000)
    expect(await verifyPassword("MyStr0ng!Pass", hashed, "pepper-1")).toBe(true)
    expect(await verifyPassword("Wrong!Pass", hashed, "pepper-1")).toBe(false)
    expect(await verifyPassword("MyStr0ng!Pass", hashed, "pepper-2")).toBe(false)

    expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true)
    expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false)
    expect(timingSafeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false)
  })

  it("generates strong temporary passwords covering all character classes", () => {
    const pw = generateTemporaryPassword(14)
    expect(pw.length).toBe(14)
    expect(pw).toMatch(/[A-Z]/)
    expect(pw).toMatch(/[a-z]/)
    expect(pw).toMatch(/[0-9]/)
    expect(pw).toMatch(/[!@#$%^&*]/)
  })

  it("creates staff, signs in, resolves active session, revokes on logout, and rejects expired sessions", async () => {
    const { db } = createMockD1()
    const created = await createD1StaffMember(
      db,
      { fullName: "Lan Barista", email: "Lan@PhaDinCafe.vn", role: "staff" },
      { passwordPepper: "pw-pep" }
    )

    const staffList = await listD1StaffMembers(db)
    expect(staffList).toHaveLength(1)
    expect(staffList[0]).toMatchObject({
      id: created.userId,
      fullName: "Lan Barista",
      email: "lan@phadincafe.vn",
      role: "staff",
      isActive: true,
    })

    const nowMs = Date.UTC(2026, 11, 30, 10, 0, 0)
    const { token, session } = await authenticateStaff(db, "lan@phadincafe.vn", created.temporaryPassword, {
      passwordPepper: "pw-pep",
      sessionPepper: "sess-pep",
      ipAddress: "203.0.113.5",
      nowMs,
    })
    expect(session.role).toBe("staff")

    const resolved = await resolveStaffSession(db, token, { sessionPepper: "sess-pep", nowMs: nowMs + 1000 })
    expect(resolved).toMatchObject({ userId: created.userId, role: "staff", isActive: true })

    // Wrong pepper or expired timestamp fails resolution.
    expect(await resolveStaffSession(db, token, { sessionPepper: "other", nowMs: nowMs + 1000 })).toBeNull()
    expect(await resolveStaffSession(db, token, { sessionPepper: "sess-pep", nowMs: nowMs + 8 * 86400_000 })).toBeNull()

    // Explicit logout revokes session immediately.
    await revokeSessionByToken(db, token, "sess-pep")
    expect(await resolveStaffSession(db, token, { sessionPepper: "sess-pep", nowMs: nowMs + 2000 })).toBeNull()
  })

  it("blocks self-deactivation and immediately revokes all sessions when an admin disables a staff member", async () => {
    const { db } = createMockD1()
    const admin = await createD1StaffMember(db, {
      fullName: "Owner",
      email: "owner@phadincafe.vn",
      role: "admin",
    })
    const staff = await createD1StaffMember(db, {
      fullName: "Minh Staff",
      email: "minh@phadincafe.vn",
      role: "staff",
    })

    // Cannot disable self.
    await expect(
      updateD1StaffMember(db, admin.userId, admin.userId, {
        fullName: "Owner",
        role: "admin",
        isActive: false,
      })
    ).rejects.toMatchObject({ code: "cannot_disable_self", status: 400 })

    // Staff logs in -> gets valid session.
    const { token } = await authenticateStaff(db, "minh@phadincafe.vn", staff.temporaryPassword)
    expect(await resolveStaffSession(db, token)).toMatchObject({ role: "staff", isActive: true })

    // Admin disables staff -> active session is revoked immediately & future logins fail with 403.
    await updateD1StaffMember(db, admin.userId, staff.userId, {
      fullName: "Minh Staff",
      role: "staff",
      isActive: false,
    })
    expect(await resolveStaffSession(db, token)).toBeNull()

    await expect(
      authenticateStaff(db, "minh@phadincafe.vn", staff.temporaryPassword)
    ).rejects.toMatchObject({ code: "account_disabled", status: 403 })
  })

  it("locks out after 5 failed login attempts and clears lockout after successful login", async () => {
    const { db } = createMockD1()
    const staff = await createD1StaffMember(db, {
      fullName: "Barista",
      email: "barista@phadincafe.vn",
      role: "staff",
    })
    const baseMs = Date.UTC(2026, 11, 30, 12, 0, 0)

    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(
        authenticateStaff(db, "barista@phadincafe.vn", "wrong-password", {
          ipAddress: "198.51.100.1",
          nowMs: baseMs + attempt * 1000,
        })
      ).rejects.toBeInstanceOf(CloudflareAuthError)
    }

    // 6th attempt even with correct password is rate-limited (429).
    await expect(
      authenticateStaff(db, "barista@phadincafe.vn", staff.temporaryPassword, {
        ipAddress: "198.51.100.1",
        nowMs: baseMs + 10_000,
      })
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 })

    // After the 15-minute lockout window passes, valid login succeeds.
    const result = await authenticateStaff(db, "barista@phadincafe.vn", staff.temporaryPassword, {
      ipAddress: "198.51.100.1",
      nowMs: baseMs + 16 * 60 * 1000,
    })
    expect(result.session.role).toBe("staff")
  })

  it("blocks distributed brute-force across rotating IPs targeting one account (10 failures)", async () => {
    const { db } = createMockD1()
    const admin = await createD1StaffMember(db, {
      fullName: "Admin",
      email: "admin-target@phadincafe.vn",
      role: "admin",
    })
    const baseMs = Date.UTC(2026, 11, 30, 13, 0, 0)

    for (let i = 0; i < 10; i++) {
      await expect(
        authenticateStaff(db, "admin-target@phadincafe.vn", "wrong", {
          ipAddress: `203.0.113.${i + 1}`,
          nowMs: baseMs + i * 1000,
        })
      ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 })
    }

    // 11th attempt from a brand-new IP is blocked by account-global lockout (429).
    await expect(
      authenticateStaff(db, "admin-target@phadincafe.vn", admin.temporaryPassword, {
        ipAddress: "198.51.100.99",
        nowMs: baseMs + 15_000,
      })
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 })
  })

  it("blocks password spraying across 20 distinct emails from a single IP", async () => {
    const { db } = createMockD1()
    const staff = await createD1StaffMember(db, {
      fullName: "Victim",
      email: "victim@phadincafe.vn",
      role: "staff",
    })
    const baseMs = Date.UTC(2026, 11, 30, 14, 0, 0)

    for (let i = 0; i < 20; i++) {
      await expect(
        authenticateStaff(db, `spray-${i}@phadincafe.vn`, "Password123!", {
          ipAddress: "192.0.2.77",
          nowMs: baseMs + i * 100,
        })
      ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 })
    }

    // 21st attempt from the same IP is blocked before credential verification.
    await expect(
      authenticateStaff(db, "victim@phadincafe.vn", staff.temporaryPassword, {
        ipAddress: "192.0.2.77",
        nowMs: baseMs + 5000,
      })
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 })
  })
})
