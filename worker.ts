import {
  CF_SESSION_COOKIE_NAME,
  isStaffRole,
  resolveStaffSession,
} from "./lib/cloudflare/auth"
import type { AppCloudflareEnv } from "./lib/cloudflare/env"
import { OPS_REALTIME_HUB_NAME } from "./lib/cloudflare/realtime-notify"
// `.open-next/worker.js` is generated during `npm run cf:build`.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore generated at build time by @opennextjs/cloudflare
import openNextHandler from "./.open-next/worker.js"

export { OpsRealtimeHub } from "./lib/cloudflare/ops-realtime-hub"

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq === -1) continue
    const key = part.slice(0, eq).trim()
    if (key === name) {
      return decodeURIComponent(part.slice(eq + 1).trim())
    }
  }
  return null
}

function isAllowedWebSocketOrigin(request: Request, requestUrl: URL): boolean {
  const originHeader = request.headers.get("origin")
  if (!originHeader) return true
  try {
    return new URL(originHeader).origin === requestUrl.origin
  } catch {
    return false
  }
}

function attachApiSecurityHeaders(response: Response): Response {
  // Never mutate WebSocket 101 upgrade responses.
  if (response.status === 101) return response
  const headers = new Headers(response.headers)
  if (!headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload")
  }
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff")
  }
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "DENY")
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

async function handleOpsRealtimeUpgrade(
  request: Request,
  env: AppCloudflareEnv
): Promise<Response> {
  if (request.method !== "GET") {
    return new Response("Method Not Allowed", { status: 405 })
  }
  const requestUrl = new URL(request.url)
  if (!isAllowedWebSocketOrigin(request, requestUrl)) {
    return new Response("Forbidden origin", { status: 403 })
  }
  if (!env.DB || !env.OPS_REALTIME_HUB) {
    return new Response("Realtime hub unavailable", { status: 503 })
  }

  // Authenticate staff/manager/admin session directly against D1 BEFORE upgrading to WebSocket.
  const rawToken = readCookieValue(request.headers.get("cookie"), CF_SESSION_COOKIE_NAME)
  if (!rawToken) {
    return new Response("Unauthorized", { status: 401 })
  }

  const session = await resolveStaffSession(env.DB, rawToken, {
    sessionPepper: env.AUTH_SESSION_PEPPER,
  })
  if (!session) {
    return new Response("Unauthorized", { status: 401 })
  }
  if (!session.isActive || !isStaffRole(session.role)) {
    return new Response("Forbidden", { status: 403 })
  }

  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected Upgrade: websocket", { status: 426 })
  }

  const stub = env.OPS_REALTIME_HUB.getByName(OPS_REALTIME_HUB_NAME)
  return stub.fetch(request)
}

const worker = {
  async fetch(
    request: Request<unknown, IncomingRequestCfProperties>,
    env: AppCloudflareEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === "/api/realtime/ops") {
      return handleOpsRealtimeUpgrade(request, env)
    }
    const response = await (openNextHandler as ExportedHandler<AppCloudflareEnv>).fetch!(
      request,
      env,
      ctx
    )
    if (url.pathname.startsWith("/api/")) {
      return attachApiSecurityHeaders(response)
    }
    return response
  },
} satisfies ExportedHandler<AppCloudflareEnv>

export default worker
