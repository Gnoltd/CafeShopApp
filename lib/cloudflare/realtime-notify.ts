import { getCloudflareContext } from "@opennextjs/cloudflare"
import type { AppCloudflareEnv } from "./env"
import type { OpsRealtimeEvent, OpsRealtimeTopic } from "./ops-realtime-hub"

export const OPS_REALTIME_HUB_NAME = "phadincafe-ops"

/**
 * Schedules a non-blocking Durable Object broadcast from any Next.js API mutation
 * route via `ctx.waitUntil(...)`. Silently no-ops outside Cloudflare Workers or
 * when the DO binding is unavailable, and never fails the caller's DB mutation.
 */
export async function notifyOpsHub(event: {
  topic: OpsRealtimeTopic
  type: string
}): Promise<void> {
  try {
    const cf = await getCloudflareContext({ async: true })
    const env = cf?.env as AppCloudflareEnv | undefined
    const hubNs = env?.OPS_REALTIME_HUB
    if (!hubNs) return

    const payload: OpsRealtimeEvent = {
      topic: event.topic,
      type: event.type,
      at: Date.now(),
    }

    const stub = hubNs.getByName(OPS_REALTIME_HUB_NAME)
    const promise = stub.broadcast(payload).catch(() => 0)

    if (cf?.ctx?.waitUntil) {
      cf.ctx.waitUntil(promise)
    } else {
      await promise
    }
  } catch {
    // Best-effort realtime fan-out; UI also has reconnect resync + fallback polling.
  }
}
