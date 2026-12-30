export type DataBackend = "supabase" | "cloudflare-d1"

/**
 * Resolves the active data/auth backend for both Server and Client code.
 * Defaults to "supabase" so the live Vercel + Supabase deployment stays
 * completely unaffected while Cloudflare D1 routes are rolled out incrementally.
 */
export function getDataBackend(): DataBackend {
  // Next.js only statically inlines direct `process.env.NEXT_PUBLIC_*` reads
  // into client bundles — never replace this with an aliased `env[...]` read.
  const publicBackend = process.env.NEXT_PUBLIC_DATA_BACKEND
  const serverBackend = (process.env as Record<string, string | undefined>).DATA_BACKEND
  const raw = serverBackend ?? publicBackend ?? "supabase"

  return raw === "cloudflare-d1" ? "cloudflare-d1" : "supabase"
}

export function isCloudflareD1Backend(): boolean {
  return getDataBackend() === "cloudflare-d1"
}
