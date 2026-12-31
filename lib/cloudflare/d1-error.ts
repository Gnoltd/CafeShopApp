/**
 * Shared base error for all Cloudflare D1 / Auth domain failures.
 * Existing domain subclasses (`D1TableSessionError`, `D1KdsError`, `D1MenuError`,
 * `CloudflareAuthError`) extend this class so HTTP route handlers map errors in one place.
 *
 * Kept free of `next/server` imports because `worker.ts` imports `lib/cloudflare/auth.ts`
 * directly outside the OpenNext bundle.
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
