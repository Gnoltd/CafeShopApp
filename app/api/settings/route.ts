import { NextResponse } from "next/server"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1ShopSettings } from "@/lib/cloudflare/menu-d1"

export async function GET() {
  try {
    const { db } = await requireD1Database()
    const settings = await getD1ShopSettings(db)
    const response = NextResponse.json(settings)
    response.headers.set("Cache-Control", "public, max-age=30, stale-while-revalidate=60")
    return response
  } catch {
    return NextResponse.json({ error: "Failed to load shop settings" }, { status: 500 })
  }
}
