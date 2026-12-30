import { afterEach, describe, expect, it } from "vitest"
import { getDataBackend, isCloudflareD1Backend } from "./backend-mode"

describe("backend-mode", () => {
  const env = process.env as Record<string, string | undefined>
  const originalDataBackend = env.DATA_BACKEND
  const originalPublicBackend = env.NEXT_PUBLIC_DATA_BACKEND

  afterEach(() => {
    if (originalDataBackend === undefined) delete env.DATA_BACKEND
    else env.DATA_BACKEND = originalDataBackend

    if (originalPublicBackend === undefined) delete env.NEXT_PUBLIC_DATA_BACKEND
    else env.NEXT_PUBLIC_DATA_BACKEND = originalPublicBackend
  })

  it("defaults to supabase when unset", () => {
    delete env.DATA_BACKEND
    delete env.NEXT_PUBLIC_DATA_BACKEND
    expect(getDataBackend()).toBe("supabase")
    expect(isCloudflareD1Backend()).toBe(false)
  })

  it("enables cloudflare-d1 via DATA_BACKEND or NEXT_PUBLIC_DATA_BACKEND", () => {
    env.DATA_BACKEND = "cloudflare-d1"
    expect(getDataBackend()).toBe("cloudflare-d1")
    expect(isCloudflareD1Backend()).toBe(true)

    delete env.DATA_BACKEND
    env.NEXT_PUBLIC_DATA_BACKEND = "cloudflare-d1"
    expect(getDataBackend()).toBe("cloudflare-d1")
    expect(isCloudflareD1Backend()).toBe(true)
  })
})
