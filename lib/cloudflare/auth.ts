import type { StaffMember, StaffRole, CreateStaffInput, UpdateStaffInput } from "@/lib/supabase/staff-data"

export const CF_SESSION_COOKIE_NAME = "phadincafe_session"
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000

const PBKDF2_ITERATIONS = 100_000
const PBKDF2_HASH = "SHA-256"
const DERIVED_KEY_BITS = 256
const SALT_BYTES = 16
const TOKEN_BYTES = 32

const RATE_LIMIT_MAX_ATTEMPTS = 5
const RATE_LIMIT_ACCOUNT_MAX_ATTEMPTS = 10
const RATE_LIMIT_IP_MAX_ATTEMPTS = 20
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000
const RATE_LIMIT_LOCKOUT_MS = 15 * 60 * 1000

export type ResolvedStaffSession = {
  userId: string
  email: string
  fullName: string
  role: string
  isActive: boolean
}

export type AuthFailureCode =
  | "invalid_credentials"
  | "account_disabled"
  | "rate_limited"
  | "invalid_input"
  | "email_exists"
  | "cannot_disable_self"
  | "not_found"

export class CloudflareAuthError extends Error {
  readonly code: AuthFailureCode
  readonly status: number
  readonly retryAfterSeconds?: number

  constructor(code: AuthFailureCode, message: string, status: number, retryAfterSeconds?: number) {
    super(message)
    this.name = "CloudflareAuthError"
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export function getSessionCookieOptions(maxAge = SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error("Invalid hex length")
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!
  }
  return diff === 0
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest("SHA-256", encoded)
  return bytesToHex(new Uint8Array(digest))
}

export async function hashSessionToken(rawToken: string, pepper = ""): Promise<string> {
  return sha256Hex(`${pepper}:${rawToken}`)
}

export function generateOpaqueSessionToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES)
  crypto.getRandomValues(bytes)
  return bytesToBase64Url(bytes)
}

export function generateTemporaryPassword(length = 14): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
  const lower = "abcdefghijkmnopqrstuvwxyz"
  const digits = "23456789"
  const symbols = "!@#$%^&*"
  const all = upper + lower + digits + symbols

  function pickChar(alphabet: string): string {
    const maxValid = Math.floor(256 / alphabet.length) * alphabet.length
    const buf = new Uint8Array(1)
    while (true) {
      crypto.getRandomValues(buf)
      if (buf[0]! < maxValid) return alphabet[buf[0]! % alphabet.length]!
    }
  }

  const chars = [pickChar(upper), pickChar(lower), pickChar(digits), pickChar(symbols)]
  while (chars.length < Math.max(length, 12)) {
    chars.push(pickChar(all))
  }

  // Fisher-Yates shuffle using CSPRNG
  const rand = new Uint8Array(chars.length)
  crypto.getRandomValues(rand)
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand[i]! % (i + 1)
    ;[chars[i], chars[j]] = [chars[j]!, chars[i]!]
  }
  return chars.join("")
}

async function derivePbkdf2(
  password: string,
  saltBytes: Uint8Array,
  iterations: number,
  pepper: string
): Promise<Uint8Array> {
  const material = new TextEncoder().encode(pepper ? `${pepper}:${password}` : password)
  const key = await crypto.subtle.importKey("raw", material, "PBKDF2", false, ["deriveBits"])
  const saltCopy = new Uint8Array(saltBytes.byteLength)
  saltCopy.set(saltBytes)
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: PBKDF2_HASH,
      salt: saltCopy.buffer,
      iterations,
    },
    key,
    DERIVED_KEY_BITS
  )
  return new Uint8Array(derived)
}

export async function hashPassword(
  password: string,
  pepper = "",
  iterations = PBKDF2_ITERATIONS
): Promise<{ hashHex: string; saltHex: string; iterations: number }> {
  const salt = new Uint8Array(SALT_BYTES)
  crypto.getRandomValues(salt)
  const derived = await derivePbkdf2(password, salt, iterations, pepper)
  return {
    hashHex: bytesToHex(derived),
    saltHex: bytesToHex(salt),
    iterations,
  }
}

export async function verifyPassword(
  password: string,
  stored: { hashHex: string; saltHex: string; iterations: number },
  pepper = ""
): Promise<boolean> {
  try {
    const salt = hexToBytes(stored.saltHex)
    const expected = hexToBytes(stored.hashHex)
    const actual = await derivePbkdf2(password, salt, stored.iterations, pepper)
    return timingSafeEqualBytes(actual, expected)
  } catch {
    return false
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

const VALID_STAFF_ROLES: ReadonlySet<string> = new Set(["staff", "manager", "admin"])

export function isStaffRole(role: string): role is StaffRole {
  return VALID_STAFF_ROLES.has(role)
}

type RateLimitRow = {
  rate_key: string
  attempts: number
  window_started_at: string
  locked_until: string | null
}

async function assertNotRateLimited(db: D1Database, rateKey: string, nowMs: number): Promise<void> {
  const row = await db
    .prepare("SELECT rate_key, attempts, window_started_at, locked_until FROM auth_rate_limits WHERE rate_key = ?")
    .bind(rateKey)
    .first<RateLimitRow>()

  if (!row?.locked_until) return
  const lockedUntilMs = Date.parse(row.locked_until)
  if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
    const retryAfter = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000))
    throw new CloudflareAuthError(
      "rate_limited",
      "Too many failed sign-in attempts. Please try again later.",
      429,
      retryAfter
    )
  }
}

async function recordLoginFailure(
  db: D1Database,
  rateKey: string,
  nowMs: number,
  maxAttempts = RATE_LIMIT_MAX_ATTEMPTS
): Promise<void> {
  const nowIso = new Date(nowMs).toISOString()
  const existing = await db
    .prepare("SELECT rate_key, attempts, window_started_at, locked_until FROM auth_rate_limits WHERE rate_key = ?")
    .bind(rateKey)
    .first<RateLimitRow>()

  const windowStartMs = existing ? Date.parse(existing.window_started_at) : 0
  const inWindow = existing && Number.isFinite(windowStartMs) && nowMs - windowStartMs < RATE_LIMIT_WINDOW_MS

  const nextAttempts = inWindow ? existing.attempts + 1 : 1
  const nextWindowStart = inWindow ? existing.window_started_at : nowIso
  const lockedUntil =
    nextAttempts >= maxAttempts
      ? new Date(nowMs + RATE_LIMIT_LOCKOUT_MS).toISOString()
      : null

  await db
    .prepare(
      `INSERT INTO auth_rate_limits (rate_key, attempts, window_started_at, locked_until)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (rate_key) DO UPDATE SET
         attempts = excluded.attempts,
         window_started_at = excluded.window_started_at,
         locked_until = excluded.locked_until`
    )
    .bind(rateKey, nextAttempts, nextWindowStart, lockedUntil)
    .run()
}

async function clearLoginFailures(db: D1Database, rateKey: string): Promise<void> {
  await db.prepare("DELETE FROM auth_rate_limits WHERE rate_key = ?").bind(rateKey).run()
}

type AuthLookupRow = {
  id: string
  email: string
  full_name: string | null
  role: string
  is_active: number
  password_hash: string
  password_salt: string
  password_iterations: number
}

export async function authenticateStaff(
  db: D1Database,
  emailInput: string,
  password: string,
  options: {
    sessionPepper?: string
    passwordPepper?: string
    ipAddress?: string | null
    userAgent?: string | null
    nowMs?: number
  } = {}
): Promise<{ token: string; session: ResolvedStaffSession }> {
  const email = normalizeEmail(emailInput)
  if (!isValidEmail(email) || !password) {
    throw new CloudflareAuthError("invalid_input", "Email and password are required.", 400)
  }

  const nowMs = options.nowMs ?? Date.now()
  const sessionPepper = options.sessionPepper ?? ""
  const passwordPepper = options.passwordPepper ?? ""
  const ipHash = options.ipAddress ? await sha256Hex(`${sessionPepper}:ip:${options.ipAddress}`) : "unknown"
  const rateKey = `login:${ipHash}:${email}`
  const accountRateKey = `login_acct:${email}`
  const ipRateKey = ipHash !== "unknown" ? `login_ip:${ipHash}` : null

  // Three-tier login throttling (checked before PBKDF2):
  // 1) (IP, email) pair (5/15m) — targeted guessing
  // 2) account-global (10/15m)  — distributed brute-force across rotating IPs
  // 3) IP-global (20/15m)       — password spraying across multiple accounts
  await assertNotRateLimited(db, rateKey, nowMs)
  await assertNotRateLimited(db, accountRateKey, nowMs)
  if (ipRateKey) {
    await assertNotRateLimited(db, ipRateKey, nowMs)
  }

  async function recordAllLoginFailures(): Promise<void> {
    await recordLoginFailure(db, rateKey, nowMs, RATE_LIMIT_MAX_ATTEMPTS)
    await recordLoginFailure(db, accountRateKey, nowMs, RATE_LIMIT_ACCOUNT_MAX_ATTEMPTS)
    if (ipRateKey) {
      await recordLoginFailure(db, ipRateKey, nowMs, RATE_LIMIT_IP_MAX_ATTEMPTS)
    }
  }

  const row = await db
    .prepare(
      `SELECT p.id, p.email, p.full_name, p.role, p.is_active,
              c.password_hash, c.password_salt, c.password_iterations
       FROM profiles p
       JOIN staff_credentials c ON c.user_id = p.id
       WHERE lower(p.email) = ?`
    )
    .bind(email)
    .first<AuthLookupRow>()

  if (!row) {
    // Perform a dummy PBKDF2 run to reduce email-enumeration timing signals.
    await hashPassword(password, passwordPepper, PBKDF2_ITERATIONS)
    await recordAllLoginFailures()
    throw new CloudflareAuthError("invalid_credentials", "Invalid email or password.", 401)
  }

  const valid = await verifyPassword(
    password,
    {
      hashHex: row.password_hash,
      saltHex: row.password_salt,
      iterations: row.password_iterations,
    },
    passwordPepper
  )

  if (!valid) {
    await recordAllLoginFailures()
    throw new CloudflareAuthError("invalid_credentials", "Invalid email or password.", 401)
  }

  if (row.is_active !== 1 || !isStaffRole(row.role)) {
    throw new CloudflareAuthError("account_disabled", "This account is disabled.", 403)
  }

  await clearLoginFailures(db, rateKey)
  await clearLoginFailures(db, accountRateKey)

  const rawToken = generateOpaqueSessionToken()
  const tokenHash = await hashSessionToken(rawToken, sessionPepper)
  const expiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString()

  await db
    .prepare(
      `INSERT INTO staff_sessions (token_hash, user_id, expires_at, ip_hash, user_agent)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(
      tokenHash,
      row.id,
      expiresAt,
      ipHash,
      options.userAgent ? options.userAgent.slice(0, 256) : null
    )
    .run()

  return {
    token: rawToken,
    session: {
      userId: row.id,
      email: row.email,
      fullName: row.full_name ?? "",
      role: row.role,
      isActive: true,
    },
  }
}

type SessionRow = {
  user_id: string
  email: string
  full_name: string | null
  role: string
  is_active: number
  expires_at: string
  revoked_at: string | null
}

/**
 * Resolves a raw session cookie against D1 `staff_sessions` + `profiles`.
 * Mirrors `current_user_role()` semantics: disabled staff (`is_active = 0`)
 * are downgraded to `"customer"` immediately without waiting for cookie expiry.
 */
export async function resolveStaffSession(
  db: D1Database,
  rawToken: string | null | undefined,
  options: { sessionPepper?: string; nowMs?: number } = {}
): Promise<ResolvedStaffSession | null> {
  if (!rawToken) return null

  const tokenHash = await hashSessionToken(rawToken, options.sessionPepper ?? "")
  const row = await db
    .prepare(
      `SELECT s.user_id, p.email, p.full_name, p.role, p.is_active, s.expires_at, s.revoked_at
       FROM staff_sessions s
       JOIN profiles p ON p.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .bind(tokenHash)
    .first<SessionRow>()

  if (!row || row.revoked_at !== null) return null

  const nowMs = options.nowMs ?? Date.now()
  const expiresMs = Date.parse(row.expires_at)
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return null

  const isActive = row.is_active === 1
  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name ?? "",
    role: isActive ? row.role : "customer",
    isActive,
  }
}

export async function revokeSessionByToken(
  db: D1Database,
  rawToken: string | null | undefined,
  sessionPepper = ""
): Promise<void> {
  if (!rawToken) return
  const tokenHash = await hashSessionToken(rawToken, sessionPepper)
  await db
    .prepare("UPDATE staff_sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE token_hash = ?")
    .bind(tokenHash)
    .run()
}

export async function revokeAllUserSessions(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(
      "UPDATE staff_sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ? AND revoked_at IS NULL"
    )
    .bind(userId)
    .run()
}

type StaffListRow = {
  id: string
  full_name: string | null
  phone: string | null
  role: StaffRole
  is_active: number
  email: string
}

export async function listD1StaffMembers(db: D1Database): Promise<StaffMember[]> {
  const { results } = await db
    .prepare(
      `SELECT id, full_name, phone, role, is_active, email
       FROM profiles
       WHERE role <> 'customer'
       ORDER BY created_at ASC`
    )
    .all<StaffListRow>()

  return (results ?? []).map((row) => ({
    id: row.id,
    fullName: row.full_name ?? "",
    phone: row.phone,
    role: row.role,
    isActive: row.is_active === 1,
    email: row.email,
  }))
}

export async function createD1StaffMember(
  db: D1Database,
  input: CreateStaffInput,
  options: { passwordPepper?: string } = {}
): Promise<{ userId: string; temporaryPassword: string }> {
  const fullName = input.fullName.trim()
  const email = normalizeEmail(input.email)
  if (!fullName || !isValidEmail(email) || !isStaffRole(input.role)) {
    throw new CloudflareAuthError("invalid_input", "Valid fullName, email, and staff role are required.", 400)
  }

  const existing = await db
    .prepare("SELECT id FROM profiles WHERE lower(email) = ?")
    .bind(email)
    .first<{ id: string }>()
  if (existing) {
    throw new CloudflareAuthError("email_exists", "An account with this email already exists.", 409)
  }

  const userId = crypto.randomUUID()
  const temporaryPassword = generateTemporaryPassword()
  const hashed = await hashPassword(temporaryPassword, options.passwordPepper ?? "")

  await db.batch([
    db
      .prepare(
        `INSERT INTO profiles (id, email, full_name, role, is_active)
         VALUES (?, ?, ?, ?, 1)`
      )
      .bind(userId, email, fullName, input.role),
    db
      .prepare(
        `INSERT INTO staff_credentials (user_id, password_hash, password_salt, password_iterations, must_change_password)
         VALUES (?, ?, ?, ?, 1)`
      )
      .bind(userId, hashed.hashHex, hashed.saltHex, hashed.iterations),
  ])

  return { userId, temporaryPassword }
}

export async function updateD1StaffMember(
  db: D1Database,
  actorUserId: string,
  targetUserId: string,
  input: UpdateStaffInput
): Promise<void> {
  const fullName = input.fullName.trim()
  if (!fullName || !isStaffRole(input.role)) {
    throw new CloudflareAuthError("invalid_input", "Valid fullName and staff role are required.", 400)
  }
  if (actorUserId === targetUserId && !input.isActive) {
    throw new CloudflareAuthError("cannot_disable_self", "You cannot disable your own admin account.", 400)
  }

  const existing = await db
    .prepare("SELECT id FROM profiles WHERE id = ? AND role <> 'customer'")
    .bind(targetUserId)
    .first<{ id: string }>()
  if (!existing) {
    throw new CloudflareAuthError("not_found", "Staff member not found.", 404)
  }

  const statements: D1PreparedStatement[] = [
    db
      .prepare("UPDATE profiles SET full_name = ?, role = ?, is_active = ? WHERE id = ?")
      .bind(fullName, input.role, input.isActive ? 1 : 0, targetUserId),
  ]

  // Immediately terminate every active session when an admin disables a staff member.
  if (!input.isActive) {
    statements.push(
      db
        .prepare(
          "UPDATE staff_sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ? AND revoked_at IS NULL"
        )
        .bind(targetUserId)
    )
  }

  await db.batch(statements)
}
