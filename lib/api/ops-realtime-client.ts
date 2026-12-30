import type { OpsRealtimeEvent, OpsRealtimeTopic } from "@/lib/cloudflare/ops-realtime-hub"

const PING_INTERVAL_MS = 25_000
const INITIAL_RETRY_MS = 1_000
const MAX_RETRY_MS = 15_000

export type OpsRealtimeSubscriptionOptions = {
  topic: OpsRealtimeTopic
  onEvent: (event: OpsRealtimeEvent) => void
  onConnectionChange?: (connected: boolean) => void
}

/**
 * Browser WebSocket client for `/api/realtime/ops` (Cloudflare Durable Object
 * `OpsRealtimeHub`). Uses exponential backoff reconnect and triggers an automatic
 * resync callback on reconnect so tablets never miss an order during brief Wi-Fi drops.
 */
export function subscribeOpsRealtime({
  topic,
  onEvent,
  onConnectionChange,
}: OpsRealtimeSubscriptionOptions): () => void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") {
    return () => {}
  }

  let closed = false
  let socket: WebSocket | null = null
  let pingTimer: number | null = null
  let retryTimer: number | null = null
  let retryDelay = INITIAL_RETRY_MS
  let hasConnectedOnce = false

  function clearTimers() {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer)
      pingTimer = null
    }
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  function scheduleReconnect() {
    if (closed || retryTimer !== null) return
    const jitter = Math.floor(Math.random() * 400)
    const delay = Math.min(retryDelay + jitter, MAX_RETRY_MS)
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS)
    retryTimer = window.setTimeout(() => {
      retryTimer = null
      connect()
    }, delay)
  }

  function connect() {
    if (closed) return
    clearTimers()

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
    const wsUrl = `${protocol}//${window.location.host}/api/realtime/ops?topic=${encodeURIComponent(topic)}`

    try {
      const ws = new WebSocket(wsUrl)
      socket = ws

      ws.addEventListener("open", () => {
        if (closed || socket !== ws) return
        const isReconnect = hasConnectedOnce
        hasConnectedOnce = true
        retryDelay = INITIAL_RETRY_MS
        onConnectionChange?.(true)

        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send("ping")
          }
        }, PING_INTERVAL_MS)

        // Resync state immediately after recovering from a disconnect.
        if (isReconnect) {
          onEvent({ topic, type: "ws.reconnected", at: Date.now() })
        }
      })

      ws.addEventListener("message", (msg) => {
        if (closed || socket !== ws) return
        if (typeof msg.data !== "string" || msg.data === "pong") return
        try {
          const parsed = JSON.parse(msg.data) as OpsRealtimeEvent
          if (parsed && typeof parsed.type === "string") {
            onEvent(parsed)
          }
        } catch {
          // Ignore malformed frames.
        }
      })

      ws.addEventListener("close", () => {
        if (socket !== ws) return
        socket = null
        clearTimers()
        onConnectionChange?.(false)
        scheduleReconnect()
      })

      ws.addEventListener("error", () => {
        if (socket !== ws) return
        try {
          ws.close()
        } catch {
          // Ignore close errors.
        }
      })
    } catch {
      onConnectionChange?.(false)
      scheduleReconnect()
    }
  }

  function handleOnlineOrVisible() {
    if (closed) return
    if (document.visibilityState === "visible" && (!socket || socket.readyState === WebSocket.CLOSED)) {
      retryDelay = INITIAL_RETRY_MS
      connect()
    }
  }

  window.addEventListener("online", handleOnlineOrVisible)
  document.addEventListener("visibilitychange", handleOnlineOrVisible)
  connect()

  return () => {
    closed = true
    clearTimers()
    window.removeEventListener("online", handleOnlineOrVisible)
    document.removeEventListener("visibilitychange", handleOnlineOrVisible)
    if (socket) {
      try {
        socket.close(1000, "Component unmounted")
      } catch {
        // Ignore close errors.
      }
      socket = null
    }
  }
}
