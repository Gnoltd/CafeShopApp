import { describe, expect, it, vi } from "vitest"

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    ctx: unknown
    env: unknown
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx
      this.env = env
    }
  },
}))

import { OpsRealtimeHub, parseOpsTopic } from "./ops-realtime-hub"

describe("OpsRealtimeHub", () => {
  it("normalizes unknown topics to 'all'", () => {
    expect(parseOpsTopic("kds")).toBe("kds")
    expect(parseOpsTopic("tables")).toBe("tables")
    expect(parseOpsTopic("all")).toBe("all")
    expect(parseOpsTopic("bogus")).toBe("all")
    expect(parseOpsTopic(null)).toBe("all")
  })

  it("broadcasts compact JSON payloads to matching hibernating sockets and closes broken ones", async () => {
    const kdsSocket = { send: vi.fn(), close: vi.fn() }
    const tableSocket = { send: vi.fn(), close: vi.fn() }
    const brokenSocket = {
      send: vi.fn(() => {
        throw new Error("broken pipe")
      }),
      close: vi.fn(),
    }

    const fakeCtx = {
      setWebSocketAutoResponse: vi.fn(),
      getWebSockets: vi.fn((tag?: string) => {
        if (tag === "kds") return [kdsSocket, brokenSocket]
        if (tag === "tables") return [tableSocket]
        if (tag === "all") return []
        return [kdsSocket, tableSocket, brokenSocket]
      }),
    }

    // Minimal global WebSocketRequestResponsePair stub for Node unit tests
    ;(globalThis as Record<string, unknown>).WebSocketRequestResponsePair = class {
      constructor(public request: string, public response: string) {}
    }

    const hub = new OpsRealtimeHub(fakeCtx as unknown as DurableObjectState, {} as never)
    expect(fakeCtx.setWebSocketAutoResponse).toHaveBeenCalledTimes(1)

    const deliveredKds = await hub.broadcast({ topic: "kds", type: "kds.recalled", at: 12345 })
    expect(deliveredKds).toBe(1)
    expect(kdsSocket.send).toHaveBeenCalledWith(
      JSON.stringify({ topic: "kds", type: "kds.recalled", at: 12345 })
    )
    expect(tableSocket.send).not.toHaveBeenCalled()
    expect(brokenSocket.close).toHaveBeenCalledWith(1011, "Broadcast delivery failed")

    const deliveredAll = await hub.broadcast({ topic: "all", type: "round.placed", at: 99999 })
    expect(deliveredAll).toBe(2)
    expect(tableSocket.send).toHaveBeenCalledWith(
      JSON.stringify({ topic: "all", type: "round.placed", at: 99999 })
    )
  })
})
