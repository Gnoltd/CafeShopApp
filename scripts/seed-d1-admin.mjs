#!/usr/bin/env node
/**
 * Bootstraps or resets an Admin account in Cloudflare D1 (`profiles` + `staff_credentials`)
 * using the exact Web Crypto PBKDF2-SHA256 derivation implemented in `lib/cloudflare/auth.ts`.
 *
 * Usage:
 *   ADMIN_EMAIL=admin@phadincafe.vn ADMIN_NAME="Admin PhaDin" npm run db:seed-admin -- --local
 *   ADMIN_EMAIL=admin@phadincafe.vn ADMIN_PASSWORD="..." npm run db:seed-admin -- --env staging --remote
 *
 * Never commit passwords or AUTH_PASSWORD_PEPPER to git.
 */
import { execFileSync } from "node:child_process"
import { randomUUID, webcrypto } from "node:crypto"
import { writeFileSync, unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const ITERATIONS = 100_000
const SALT_BYTES = 16
const KEY_BITS = 256

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function generateStrongPassword(length = 16) {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
  const lower = "abcdefghijkmnopqrstuvwxyz"
  const digits = "23456789"
  const symbols = "!@#$%^&*"
  const all = upper + lower + digits + symbols
  const pick = (alphabet) => {
    const maxValid = Math.floor(256 / alphabet.length) * alphabet.length
    const buf = new Uint8Array(1)
    while (true) {
      webcrypto.getRandomValues(buf)
      if (buf[0] < maxValid) return alphabet[buf[0] % alphabet.length]
    }
  }
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)]
  while (chars.length < length) chars.push(pick(all))
  const rand = new Uint8Array(chars.length)
  webcrypto.getRandomValues(rand)
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand[i] % (i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join("")
}

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`
}

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? "admin@phadincafe.vn").trim().toLowerCase()
  const fullName = (process.env.ADMIN_NAME ?? "PhaDinCafe Admin").trim()
  const passwordPepper = process.env.AUTH_PASSWORD_PEPPER ?? ""
  const generated = !process.env.ADMIN_PASSWORD
  const password = process.env.ADMIN_PASSWORD || generateStrongPassword()

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error(`Invalid ADMIN_EMAIL: ${email}`)
    process.exit(1)
  }

  const salt = new Uint8Array(SALT_BYTES)
  webcrypto.getRandomValues(salt)
  const material = new TextEncoder().encode(passwordPepper ? `${passwordPepper}:${password}` : password)
  const key = await webcrypto.subtle.importKey("raw", material, "PBKDF2", false, ["deriveBits"])
  const derived = await webcrypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    key,
    KEY_BITS
  )

  const userId = randomUUID()
  const hashHex = bytesToHex(new Uint8Array(derived))
  const saltHex = bytesToHex(salt)

  const sql = `
INSERT INTO profiles (id, email, full_name, role, is_active)
VALUES (${sqlLiteral(userId)}, ${sqlLiteral(email)}, ${sqlLiteral(fullName)}, 'admin', 1)
ON CONFLICT (email) DO UPDATE SET
  full_name = excluded.full_name,
  role = 'admin',
  is_active = 1;

INSERT INTO staff_credentials (user_id, password_hash, password_salt, password_iterations, must_change_password)
SELECT id, ${sqlLiteral(hashHex)}, ${sqlLiteral(saltHex)}, ${ITERATIONS}, 0
FROM profiles
WHERE lower(email) = ${sqlLiteral(email)}
ON CONFLICT (user_id) DO UPDATE SET
  password_hash = excluded.password_hash,
  password_salt = excluded.password_salt,
  password_iterations = excluded.password_iterations,
  must_change_password = 0,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
`

  const tmpFile = join(tmpdir(), `phadincafe-seed-admin-${Date.now()}.sql`)
  writeFileSync(tmpFile, sql, { mode: 0o600 })

  const extraArgs = process.argv.slice(2)
  const hasYes = extraArgs.includes("-y") || extraArgs.includes("--yes")
  const needsYes = extraArgs.includes("--remote") && !hasYes
  const wranglerArgs = [
    "wrangler",
    "d1",
    "execute",
    "DB",
    "--file",
    tmpFile,
    ...(extraArgs.length ? extraArgs : ["--local"]),
    ...(needsYes ? ["-y"] : []),
  ]

  try {
    execFileSync("npx", wranglerArgs, {
      stdio: "inherit",
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    })
    console.log(`\nAdmin account seeded for ${email} (role=admin, is_active=1).`)
    if (generated) {
      console.log(`Generated temporary password (save securely now — will not be shown again):\n  ${password}`)
    }
  } finally {
    try {
      unlinkSync(tmpFile)
    } catch {
      // Ignore cleanup errors
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
