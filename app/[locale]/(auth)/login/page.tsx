import { headers } from "next/headers"
import { LoginForm } from "@/components/auth/login-form"
import { getOptionalCloudflareEnv } from "@/lib/cloudflare/env"

export default async function LoginPage() {
  const requestHeaders = await headers()
  const nonce = requestHeaders.get("x-nonce") ?? undefined
  const cfEnv = await getOptionalCloudflareEnv()
  const turnstileSiteKey =
    cfEnv?.NEXT_PUBLIC_TURNSTILE_SITE_KEY ??
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ??
    ""
  return <LoginForm nonce={nonce} turnstileSiteKey={turnstileSiteKey} />
}
