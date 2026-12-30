import type { NextRequest } from "next/server"
import { jsonNoStore, requireApiSession } from "@/lib/cloudflare/api-auth"
import { detectVerifiedImageType } from "@/lib/cloudflare/menu-d1"
import { MENU_ITEM_IMAGE_MAX_BYTES } from "@/lib/supabase/menu-data"

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiSession(request, ["manager", "admin"])
    if (!auth.ok) return auth.response

    if (!auth.env.MENU_MEDIA_BUCKET) {
      return jsonNoStore({ error: "Media storage binding unavailable" }, { status: 503 })
    }

    const formData = await request.formData().catch(() => null)
    const file = formData?.get("file")
    if (!(file instanceof File)) {
      return jsonNoStore({ error: "Missing file field" }, { status: 400 })
    }
    if (file.size === 0 || file.size > MENU_ITEM_IMAGE_MAX_BYTES) {
      return jsonNoStore({ error: "Image must be under 5 MB" }, { status: 400 })
    }

    const buffer = await file.arrayBuffer()
    const verified = detectVerifiedImageType(new Uint8Array(buffer))
    if (!verified) {
      return jsonNoStore({ error: "Unsupported image format (JPEG, PNG, WebP, GIF only)" }, { status: 400 })
    }

    const key = `menu/${crypto.randomUUID()}.${verified.extension}`
    await auth.env.MENU_MEDIA_BUCKET.put(key, buffer, {
      httpMetadata: {
        contentType: verified.mimeType,
        cacheControl: "public, max-age=31536000, immutable",
      },
    })

    const customOrigin = (process.env.NEXT_PUBLIC_MEDIA_ORIGIN ?? "").replace(/\/$/, "")
    const url = customOrigin ? `${customOrigin}/${key}` : `/api/media/${key}`
    return jsonNoStore({ url, key }, { status: 201 })
  } catch {
    return jsonNoStore({ error: "Failed to upload menu image" }, { status: 500 })
  }
}
