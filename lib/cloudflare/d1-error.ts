import { NextResponse } from "next/server"

/**
 * Shared base error for all Cloudflare D1 / Auth domain failures.
 * Existing domain subclasses (`D1TableSessionError`, `D1KdsError`, `D1MenuError`,
 * `CloudflareAuthError`) extend this class so HTTP route handlers map errors in one place.
 */
export class D1DomainError extends Error {
  readonly code: string
  readonly status: number
  readonly retryAfterSeconds?: number

  constructor(code: string, message: string, status: number, retryAfterSeconds?: number) {
    super(message)
    this.name = "D1DomainError"
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export function isD1DomainError(error: unknown): error is D1DomainError {
  return error instanceof D1DomainError
}

export function toDomainErrorResponse(error: unknown): NextResponse {
  if (isD1DomainError(error)) {
    const headers: Record<string, string> = { "Cache-Control": "no-store" }
    if (error.retryAfterSeconds !== undefined) {
      headers["Retry-After"] = String(error.retryAfterSeconds)
    }
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers }
    )
  }
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  )
}
