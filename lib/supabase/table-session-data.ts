import type { RealPaymentMethod } from "./order-mapping"

export type TableSessionCartItem = {
  id: string
  menuItemId: string
  nameVi: string
  nameEn: string
  sizeId: string | null
  modifierIds: string[]
  note: string | null
  unitPrice: number
  quantity: number
  version: number
}

export type TableSessionRoundItem = {
  id?: string
  nameVi: string
  nameEn: string
  quantity: number
  unitPrice: number
  note: string | null
}

export type TableSessionRound = {
  id: string
  createdAt: number
  status: string
  paymentStatus: string
  paymentMethod: RealPaymentMethod | null
  subtotal: number
  taxAmount: number
  total: number
  items: TableSessionRoundItem[]
}

export type TableSession = {
  /** Active session id, or null when this table has no active session yet. */
  sessionId: string | null
  hasSession: boolean
  paymentPending: boolean
  checkoutPromoCode: string | null
  checkoutDiscountAmount: number
  cartItems: TableSessionCartItem[]
  rounds: TableSessionRound[]
  unpaidTotal: number
}

export type AddCartItemInput = {
  menuItemId: string
  sizeId?: string | null
  modifierIds: string[]
  note?: string | null
  quantity?: number
}

export type PlaceTableRoundResult = {
  orderId: string
  total: number
}

/**
 * Capability port for guest table-session operations keyed by QR token.
 * Hides Supabase RPC names, cash-only checkout defaults, optimistic versions,
 * and historical DB compatibility fallbacks behind one contract.
 */
export type TableSessionPort = {
  getSession: (qrToken: string) => Promise<TableSession>
  addCartItem: (qrToken: string, input: AddCartItemInput) => Promise<void>
  updateCartItemQuantity: (
    qrToken: string,
    cartItemId: string,
    delta: number,
    expectedVersion?: number
  ) => Promise<void>
  removeCartItem: (qrToken: string, cartItemId: string) => Promise<void>
  placeRound: (qrToken: string, submissionId?: string) => Promise<PlaceTableRoundResult>
  abandonSession: (qrToken: string) => Promise<boolean>
  requestBill: (qrToken: string) => Promise<void>
  /** Guest cancels a whole unconfirmed round (`status === 'paid'`). */
  cancelRound?: (qrToken: string, orderId: string) => Promise<void>
  /** Guest cancels a single item inside an unconfirmed round (`status === 'paid'`). */
  cancelRoundItem?: (qrToken: string, orderId: string, itemId: string) => Promise<void>
}

/**
 * Returns true when an error indicates an optimistic-version conflict on a
 * shared cart row (`stale_cart_item`), whether thrown as an Error instance
 * or returned as a PostgREST error object.
 */
export function isStaleCartItemError(error: unknown): boolean {
  if (error instanceof Error) return error.message.includes("stale_cart_item")
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message).includes("stale_cart_item")
  }
  return false
}

