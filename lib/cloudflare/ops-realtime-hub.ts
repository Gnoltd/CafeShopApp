import { DurableObject } from "cloudflare:workers"
import type { AppCloudflareEnv } from "./env"

export type OpsRealtimeTopic = "kds" | "tables" | "all"

export type OpsRealtimeEvent = {
  topic: OpsRealtimeTopic
  type: string
  at: number
}

const VALID_TOPICS: ReadonlySet<string> = new Set(["kds", "tables", "all"])

export function parseOpsTopic(raw: string | null | undefined): OpsRealtimeTopic {
  if (raw && VALID_TOPICS.has(raw)) return raw as OpsRealtimeTopic
  return "all"
}

/**
 * Cloudflare Durable Object broadcasting KDS & Tables invalidation events to
 * authenticated staff tablets via the WebSocket Hibernation API.
 *
 * Hibernation keeps idle duration at 0 GB-s while tablets remain connected all
 * day, keeping the deployment comfortably inside Cloudflare Workers Free Tier.
 * Payloads deliberately carry only minimal event metadata (never qr_code_token or PII).
 */
export class OpsRealtimeHub extends DurableObject<AppCloudflareEnv> {
  constructor(ctx: DurableObjectState, env: AppCloudflareEnv) {
    super(ctx, env)
    // Auto-reply to client keep-alive pings without waking the DO from hibernation.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected Upgrade: websocket", { status: 426 })
    }

    const url = new URL(request.url)
    const topic = parseOpsTopic(url.searchParams.get("topic"))

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.ctx.acceptWebSocket(server, [topic])

    return new Response(null, {
      status: 101,
      webSocket: client,
    })
  }

  /**
   * RPC method invoked by Next.js API mutation routes via `ctx.waitUntil(...)`.
   * Fans out a compact invalidation signal to matching hibernating WebSockets.
   */
  async broadcast(event: OpsRealtimeEvent): Promise<number> {
    const payload = JSON.stringify({
      topic: event.topic,
      type: event.type,
      at: event.at,
    })

    const targets =
      event.topic === "all"
        ? this.ctx.getWebSockets()
        : Array.from(
            new Set([
              ...this.ctx.getWebSockets(event.topic),
              ...this.ctx.getWebSockets("all"),
            ])
          )

    let delivered = 0
    for (const socket of targets) {
      try {
        socket.send(payload)
        delivered += 1
      } catch {
        try {
          socket.close(1011, "Broadcast delivery failed")
        } catch {
          // Socket already closed.
        }
      }
    }
    return delivered
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (message === "ping") {
      try {
        ws.send("pong")
      } catch {
        // Ignore closed socket.
      }
    }
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason)
    } catch {
      // Ignore already-closed socket.
    }
  }

  webSocketError(ws: WebSocket): void {
    try {
      ws.close(1011, "WebSocket error")
    } catch {
      // Ignore already-closed socket.
    }
  }
}
