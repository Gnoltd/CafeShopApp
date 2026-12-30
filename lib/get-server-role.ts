import { cookies } from "next/headers"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { CF_SESSION_COOKIE_NAME, resolveStaffSession } from "@/lib/cloudflare/auth"
import { getOptionalCloudflareEnv } from "@/lib/cloudflare/env"
import { createClient } from "@/lib/supabase/server"
import { getCurrentRole } from "@/lib/get-current-role"

/**
 * Defense-in-depth server-side role resolver for protected layouts/pages
 * (`/staff/*`, `/admin/*`). Always verifies the session independently of
 * middleware's `x-resolved-role` header, switching cleanly between
 * Cloudflare D1 sessions and Supabase Auth based on DATA_BACKEND.
 */
export async function getServerRole(): Promise<string | null> {
  if (isCloudflareD1Backend()) {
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

  const supabase = await createClient()
  return getCurrentRole(supabase)
}
