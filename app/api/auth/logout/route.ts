import type { NextRequest } from "next/server"
import {
  CF_SESSION_COOKIE_NAME,
  getSessionCookieOptions,
  revokeSessionByToken,
} from "@/lib/cloudflare/auth"
import { getOptionalCloudflareEnv } from "@/lib/cloudflare/env"
import { jsonNoStore } from "@/lib/cloudflare/api-auth"

export async function POST(request: NextRequest) {
  try {
    const rawToken = request.cookies.get(CF_SESSION_COOKIE_NAME)?.value
    const env = await getOptionalCloudflareEnv()
    if (rawToken && env?.DB) {
      await revokeSessionByToken(env.DB, rawToken, env.AUTH_SESSION_PEPPER)
    }
  } catch {
    // Always clear the client cookie even if DB revocation failed.
  }

  const response = jsonNoStore({ ok: true })
  response.cookies.set(CF_SESSION_COOKIE_NAME, "", getSessionCookieOptions(0))
  return response
}
