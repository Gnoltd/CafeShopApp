import { notFound } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { ProductDetail } from "@/components/customer/product-detail"
import { resolvePhadinMenuItemById } from "@/lib/phadin-menu-catalog"
import { createClient } from "@/lib/supabase/server"
import { getMenuItemById } from "@/lib/supabase/menu-data"
import { getPublicMenuData } from "@/lib/supabase/menu-data-cached"

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ itemId: string }>
}) {
  const { itemId } = await params
  // Cached public catalog first (same 20s cache as /menu); the per-item DB
  // query only runs for an id the cached catalog doesn't know yet.
  const cached = (await getPublicMenuData().catch(() => null))?.items.find((i) => i.id === itemId)
  const item =
    cached ??
    resolvePhadinMenuItemById(itemId, await getMenuItemById(await createClient(), itemId).catch(() => null))
  if (!item) notFound()

  const t = await getTranslations("Customer")
  return (
    <>
      <h1 className="sr-only">{t("menuTitle")}</h1>
      <ProductDetail item={item} />
    </>
  )
}
