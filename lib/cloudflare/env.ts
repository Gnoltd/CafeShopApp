import { getCloudflareContext } from "@opennextjs/cloudflare"
import type { OpsRealtimeHub } from "./ops-realtime-hub"

export type AppCloudflareEnv = CloudflareEnv & {
  DB?: D1Database
  MENU_MEDIA_BUCKET?: R2Bucket
  OPS_REALTIME_HUB?: DurableObjectNamespace<OpsRealtimeHub>
  DATA_BACKEND?: string
  AUTH_SESSION_PEPPER?: string
  AUTH_PASSWORD_PEPPER?: string
  TURNSTILE_SECRET?: string
  TURNSTILE_HOSTNAMES?: string
  NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string
}

/**
 * Returns the active Cloudflare Worker bindings when running inside OpenNext / workerd.
 * Returns null gracefully when invoked outside a Cloudflare Worker context (e.g., plain Node tests).
 */
export async function getOptionalCloudflareEnv(): Promise<AppCloudflareEnv | null> {
  try {
    const ctx = await getCloudflareContext({ async: true })
    return (ctx?.env as AppCloudflareEnv | undefined) ?? null
  } catch {
    return null
  }
}

export async function requireD1Database(): Promise<{
  db: D1Database
  env: AppCloudflareEnv
}> {
  const env = await getOptionalCloudflareEnv()
  if (!env?.DB) {
    throw new Error("Cloudflare D1 binding `DB` is not available in the current runtime.")
  }
  return { db: env.DB, env }
}
