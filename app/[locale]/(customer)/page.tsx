import { getLocale, getTranslations } from "next-intl/server"
import { Clock, Info, MapPin, Phone } from "lucide-react"
import { Link } from "@/i18n/navigation"
import { ScanQrButton } from "@/components/customer/scan-qr-button"
import { ItemImage } from "@/components/customer/item-image"
import { formatVND } from "@/lib/format"
import { getPublicMenuData } from "@/lib/supabase/menu-data-cached"
import { getShopSettings } from "@/lib/supabase/settings-data"
import { createClient } from "@/lib/supabase/server"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { requireD1Database } from "@/lib/cloudflare/env"
import { getD1ShopSettings } from "@/lib/cloudflare/menu-d1"

const BEST_SELLER_LIMIT = 6

export default async function HomePage() {
  const [t, tBrand, tMenu, locale] = await Promise.all([
    getTranslations("Home"),
    getTranslations("Brand"),
    getTranslations("Menu"),
    getLocale(),
  ])
  const [{ items }, shop] = await Promise.all([
    getPublicMenuData(),
    isCloudflareD1Backend()
      ? requireD1Database().then(({ db }) => getD1ShopSettings(db))
      : createClient().then((supabase) => getShopSettings(supabase)),
  ])

  const bestSellers = items.filter((i) => i.isPopular && i.isAvailable).slice(0, BEST_SELLER_LIMIT)
  const shopName = shop.shopName || tBrand("name")

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pt-3 pb-8 md:max-w-5xl md:px-8 md:pt-6">
      <section className="home-rise nb-border nb-shadow rounded-xl bg-primary p-5 text-primary-foreground md:p-8">
        <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.08em] opacity-85">{t("welcome")}</p>
        <h1 className="mb-2.5 font-playfair text-[34px] font-extrabold italic leading-tight">{shopName}</h1>
        <p className="mb-5 max-w-[42ch] text-sm leading-relaxed opacity-95">{t("scanMessage")}</p>
        <div className="flex flex-col gap-3 md:max-w-sm">
          <ScanQrButton className="bg-background text-primary" />
          <Link
            href="/menu"
            className="flex h-12 w-full items-center justify-center rounded-xl border-2 border-primary-foreground/80 text-sm font-bold transition-colors hover:bg-primary-foreground/10"
          >
            {t("viewMenu")}
          </Link>
        </div>
      </section>

      {bestSellers.length > 0 && (
        <section className="home-rise space-y-3" style={{ animationDelay: "90ms" }}>
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-extrabold text-card-foreground">{t("bestSellers")}</h2>
            <span className="nb-border-sm rounded-full bg-secondary px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-secondary-foreground">
              {tMenu("popular")}
            </span>
          </div>
          <div className="relative">
          <ul className="flex snap-x snap-mandatory gap-3.5 overflow-x-auto pr-6 pb-2 [scrollbar-width:none] md:grid md:grid-cols-3 md:overflow-visible md:pr-0 lg:grid-cols-6">
            {bestSellers.map((item) => (
              <li key={item.id} className="w-[168px] shrink-0 snap-start md:w-auto">
                <Link href={`/menu/${item.id}`} className="nb-border nb-shadow flex h-full flex-col overflow-hidden rounded-xl bg-card">
                  <ItemImage item={item} className="h-[132px] w-full border-b-[2.5px] border-ink" sizes="(max-width: 768px) 168px, 200px" />
                  <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
                    <p className="line-clamp-2 text-base font-bold leading-snug text-card-foreground">
                      {locale === "vi" ? item.nameVi : item.nameEn}
                    </p>
                    <p className="text-sm font-extrabold text-price">{formatVND(item.basePrice)}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent md:hidden" />
          </div>
        </section>
      )}

      {(shop.address || shop.openingHours || shop.phone) && (
        <section className="home-rise nb-border nb-shadow flex flex-col gap-3.5 rounded-xl bg-card p-4" style={{ animationDelay: "180ms" }}>
          {shop.address && <InfoRow icon={MapPin} label={t("addressLabel")} value={shop.address} />}
          {shop.openingHours && <InfoRow icon={Clock} label={t("hoursLabel")} value={shop.openingHours} />}
          {shop.phone && <InfoRow icon={Phone} label={t("phoneLabel")} value={shop.phone} />}
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/60 p-3">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-secondary" aria-hidden />
            <p className="text-xs leading-relaxed text-muted-foreground">{t("storeNote")}</p>
          </div>
        </section>
      )}
    </div>
  )
}

function InfoRow({ icon: Icon, label, value }: { icon: typeof MapPin; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3">
      <div className="nb-border-sm flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
        <Icon className="h-5 w-5" aria-hidden />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
        <p className="text-sm font-semibold text-card-foreground">{value}</p>
      </div>
    </div>
  )
}
