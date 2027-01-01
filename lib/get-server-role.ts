import { cookies } from "next/headers"
import { CF_SESSION_COOKIE_NAME, resolveStaffSession } from "@/lib/cloudflare/auth"
import { getOptionalCloudflareEnv } from "@/lib/cloudflare/env"

/**
 * Defense-in-depth server-side role resolver for protected layouts/pages
 * (`/staff/*`, `/admin/*`). Always verifies the D1 staff session independently
 * of middleware's `x-resolved-role` header.
 */
export async function getServerRole(): Promise<string | null> {
  try {
    const cookieStore = await cookies()
    const rawToken = cookieStore.get(CF_SESSION_COOKIE_NAME)?.value
    if (!rawToken) return null
    const env = await getOptionalCloudflareEnv()
    if (!env?.DB) return null
    const session = await resolveStaffSession(env.DB, rawToken, {
      sessionPepper: env.AUTH_SESSION_PEPPER,
    })
    return session?.role ?? null
  } catch {
    return null
  }
}
