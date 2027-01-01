import { getTranslations } from "next-intl/server"
import { MenuManagement } from "@/components/admin/menu-management"
import { resolvePhadinCatalog } from "@/lib/phadin-menu-catalog"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1Categories, getD1MenuItems } from "@/lib/cloudflare/menu-d1"

export default async function AdminMenuPage() {
  const t = await getTranslations("Admin")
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
