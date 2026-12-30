import { NextResponse } from "next/server"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1PublicMenuData } from "@/lib/cloudflare/menu-d1"

export async function GET() {
  try {
    const { db } = await requireD1Database()
    const data = await getD1PublicMenuData(db)
    const response = NextResponse.json(data)
    response.headers.set("Cache-Control", "public, max-age=20, stale-while-revalidate=60")
    return response
  } catch {
    return NextResponse.json({ error: "Failed to load menu" }, { status: 500 })
  }
}
