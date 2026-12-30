import { NextResponse, type NextRequest } from "next/server"
import { getOptionalCloudflareEnv } from "@/lib/cloudflare/env"

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  const { key } = await context.params
  if (!key?.length || key.some((segment) => !SAFE_SEGMENT.test(segment) || segment === "." || segment === "..")) {
    return NextResponse.json({ error: "Invalid media key" }, { status: 400 })
  }

  const env = await getOptionalCloudflareEnv()
  if (!env?.MENU_MEDIA_BUCKET) {
    return NextResponse.json({ error: "Media bucket unavailable" }, { status: 503 })
  }

  const objectKey = key.join("/")
  const object = await env.MENU_MEDIA_BUCKET.get(objectKey)
  if (!object) {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }

  const headers = new Headers()
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream")
  headers.set("Cache-Control", "public, max-age=31536000, immutable")
  headers.set("X-Content-Type-Options", "nosniff")
  if (object.httpEtag) {
    headers.set("ETag", object.httpEtag)
  }

  return new NextResponse(object.body as BodyInit, { status: 200, headers })
}
