import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TableSession, TableSessionPort, TableSessionRound } from "@/lib/supabase/table-session-data"
import { useTableSession } from "./useTableSession"

// Seam: useTableSession's idle-draft timeout with an injected TableSessionPort and fake timers.

const round = (status: string): TableSessionRound => ({
  id: `r-${status}`,
  createdAt: 0,
  status,
  paymentStatus: status === "cancelled" ? "failed" : "pending",
  paymentMethod: null,
  subtotal: 30000,
  taxAmount: 0,
  total: 30000,
  items: [],
})

function port(rounds: TableSessionRound[]) {
  const snapshot: TableSession = {
    sessionId: "s1",
    hasSession: true,
    paymentPending: false,
    checkoutPromoCode: null,
    checkoutDiscountAmount: 0,
    cartItems: [],
    rounds,
    unpaidTotal: 0,
  }
  return {
    getSession: vi.fn(async () => structuredClone(snapshot)),
    addCartItem: vi.fn(),
    updateCartItemQuantity: vi.fn(),
    removeCartItem: vi.fn(),
    placeRound: vi.fn(),
    abandonSession: vi.fn(async () => true),
    requestBill: vi.fn(),
  } as unknown as TableSessionPort
}

async function idleFor(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe("useTableSession idle timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it("prompts and then abandons a session whose only Rounds were cancelled", async () => {
    const p = port([round("cancelled")])
    const { result } = renderHook(() => useTableSession("tok", { port: p }))
    await idleFor(0)
    await idleFor(5 * 60 * 1000)
    expect(result.current.showIdlePrompt).toBe(true)
    await idleFor(60 * 1000)
    expect(p.abandonSession).toHaveBeenCalledWith("tok")
  })

  it("never idles out a session with an open Round", async () => {
    const p = port([round("cancelled"), round("preparing")])
    const { result } = renderHook(() => useTableSession("tok", { port: p }))
    await idleFor(0)
    await idleFor(7 * 60 * 1000)
    expect(result.current.showIdlePrompt).toBe(false)
    expect(p.abandonSession).not.toHaveBeenCalled()
  })
})
