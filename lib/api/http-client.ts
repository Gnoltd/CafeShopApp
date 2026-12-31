export class HttpApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = "HttpApiError"
    this.status = status
    this.code = code
  }
}

export type RequestJsonOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  formData?: FormData
  preferCodeMessage?: boolean
  fallbackMessage?: string
}

async function parseErrorResponse(
  response: Response,
  options: Pick<RequestJsonOptions, "preferCodeMessage" | "fallbackMessage">
): Promise<HttpApiError> {
  const defaultMsg = options.fallbackMessage
    ? `${options.fallbackMessage} (${response.status})`
    : `Request failed (${response.status})`
  try {
    const payload = (await response.json()) as { error?: string; code?: string } | null
    const code = typeof payload?.code === "string" && payload.code ? payload.code : undefined
    const errText = typeof payload?.error === "string" && payload.error ? payload.error : undefined
    const message = options.preferCodeMessage
      ? (code ?? errText ?? defaultMsg)
      : (errText ?? code ?? defaultMsg)
    return new HttpApiError(message, response.status, code)
  } catch {
    return new HttpApiError(defaultMsg, response.status)
  }
}

function buildFetchInit(options: RequestJsonOptions): RequestInit {
  const init: RequestInit = {
    method: options.method ?? "GET",
    credentials: "same-origin",
  }
  if (options.formData) {
    init.body = options.formData
  } else if (options.body !== undefined) {
    init.headers = { "Content-Type": "application/json" }
    init.body = JSON.stringify(options.body)
  }
  return init
}

export async function requestJson<T>(url: string, options: RequestJsonOptions = {}): Promise<T> {
  const response = await fetch(url, buildFetchInit(options))
  if (!response.ok) {
    throw await parseErrorResponse(response, options)
  }
  return (await response.json()) as T
}

export async function requestJsonOrNull<T>(
  url: string,
  options: RequestJsonOptions = {}
): Promise<T | null> {
  const response = await fetch(url, buildFetchInit(options))
  if (response.status === 404) return null
  if (!response.ok) {
    throw await parseErrorResponse(response, options)
  }
  return (await response.json()) as T
}
