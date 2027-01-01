import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1PublicMenuData } from "@/lib/cloudflare/menu-d1"
import type { MenuCategory, MenuItem } from "./menu-data"

/** Public (non-personalized) menu catalog for guest pages, read from D1. */
export async function getPublicMenuData(): Promise<{ categories: MenuCategory[]; items: MenuItem[] }> {
  const { db } = await requireD1Database()
  return getD1PublicMenuData(db)
}
