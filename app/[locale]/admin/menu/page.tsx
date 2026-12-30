import { getTranslations } from "next-intl/server"
import { MenuManagement } from "@/components/admin/menu-management"
import { resolvePhadinCatalog, syncPhadinMenuIfNeeded } from "@/lib/phadin-menu-catalog"
import { createClient } from "@/lib/supabase/server"
import { getCategories, getMenuItems } from "@/lib/supabase/menu-data"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1Categories, getD1MenuItems } from "@/lib/cloudflare/menu-d1"

export default async function AdminMenuPage() {
  const t = await getTranslations("Admin")
  if (isCloudflareD1Backend()) {
    const { db } = await requireD1Database()
    const [categories, items] = await Promise.all([getD1Categories(db), getD1MenuItems(db)])
    const resolved = resolvePhadinCatalog(categories, items)
    return (
      <>
        <h1 className="sr-only">{t("menuTitle")}</h1>
        <MenuManagement categories={resolved.categories} initialItems={resolved.items} />
      </>
    )
  }

  const supabase = await createClient()
  let [categories, items] = await Promise.all([getCategories(supabase), getMenuItems(supabase)])
  const synced = await syncPhadinMenuIfNeeded(supabase, items)
  if (synced) {
    ;[categories, items] = await Promise.all([getCategories(supabase), getMenuItems(supabase)])
  }
  const resolved = resolvePhadinCatalog(categories, items)

  return (
    <>
      <h1 className="sr-only">{t("menuTitle")}</h1>
      <MenuManagement categories={resolved.categories} initialItems={resolved.items} />
    </>
  )
}
