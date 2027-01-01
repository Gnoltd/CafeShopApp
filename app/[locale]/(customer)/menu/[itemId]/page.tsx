import { notFound } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { ProductDetail } from "@/components/customer/product-detail"
import { resolvePhadinMenuItemById } from "@/lib/phadin-menu-catalog"
import { getPublicMenuData } from "@/lib/supabase/menu-data-cached"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1MenuItemById } from "@/lib/cloudflare/menu-d1"

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ itemId: string }>
}) {
  const { itemId } = await params
  // Public catalog first; the per-item query only runs for an id the catalog doesn't know.
  const cached = (await getPublicMenuData().catch(() => null))?.items.find((i) => i.id === itemId)
  const fallbackItem = cached
    ? null
    : await requireD1Database()
        .then(({ db }) => getD1MenuItemById(db, itemId))
        .catch(() => null)
  const item = cached ?? resolvePhadinMenuItemById(itemId, fallbackItem)
  if (!item) notFound()

  const t = await getTranslations("Customer")
  return (
    <>
      <h1 className="sr-only">{t("menuTitle")}</h1>
      <ProductDetail item={item} />
    </>
  )
}
