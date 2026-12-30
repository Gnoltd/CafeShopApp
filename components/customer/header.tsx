"use client"

import { motion } from "framer-motion"
import { Coffee, ArrowLeft } from "lucide-react"
import { useTranslations } from "next-intl"
import { Link, usePathname, useRouter } from "@/i18n/navigation"
import { cn } from "@/lib/utils"
import { useHeaderActionsClearance } from "@/hooks/useHeaderActionsClearance"

const DESKTOP_NAV = [
  { href: "/", labelKey: "home" },
  { href: "/menu", labelKey: "menu" },
] as const

export function CustomerHeader({ showBack = false }: { showBack?: boolean }) {
  const t = useTranslations("Brand")
  const tNav = useTranslations("Nav")
  const tCustomer = useTranslations("Customer")
  const router = useRouter()
  const pathname = usePathname()
  // #header-actions-stack (RoleBadge + ThemeToggle + LanguageSwitcher) is
  // fixed top-right and can be wider than a static guess, especially at
  // tablet widths — measure it so nav items never end up hidden behind it.
  const actionsClearance = useHeaderActionsClearance()

  return (
    <header className="sticky top-0 z-40 border-b-2 border-ink bg-background">
      <div
        className="mx-auto flex h-14 max-w-7xl items-center gap-2 pl-4 md:h-16"
        style={{ paddingRight: actionsClearance }}
      >
        {/* Back button — mobile only when showBack, never on the home root itself */}
        {showBack && pathname !== "/" && (
          <button
            type="button"
            onClick={() => router.back()}
            className="-ml-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-muted md:hidden"
            aria-label={tCustomer("back")}
          >
            <ArrowLeft className="h-6 w-6 text-card-foreground" />
          </button>
        )}

        {/* Logo */}
        <Link href="/" className="flex min-w-0 items-center gap-2 md:gap-2.5">
          <span className="flex shrink-0 items-center justify-center text-primary md:border-[2.5px] md:border-ink md:shadow-[2px_2px_0_var(--ink)] md:h-10 md:w-10 md:rounded-xl md:bg-primary md:text-primary-foreground">
            <Coffee className="h-6 w-6 md:h-5 md:w-5" />
          </span>
          <span className="truncate text-xl font-extrabold tracking-tight text-primary md:text-lg">{t("name")}</span>
        </Link>

        {/* Desktop navigation — hidden on mobile */}
        <nav className="ml-10 hidden items-center gap-7 md:flex">
          {DESKTOP_NAV.map((item) => {
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname === item.href || pathname.startsWith(`${item.href}/`)

            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex items-center pb-1 text-sm transition-colors",
                  isActive
                    ? "font-bold text-primary"
                    : "text-muted-foreground hover:text-card-foreground"
                )}
              >
                <span>{tNav(item.labelKey)}</span>
                {/* Active indicator underline */}
                {isActive && (
                  <motion.span
                    layoutId="header-nav-active"
                    className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-primary"
                    transition={{ type: "spring", stiffness: 300, damping: 22 }}
                  />
                )}
              </Link>
            )
          })}
        </nav>
        <div className="flex-1" />
      </div>
    </header>
  )
}
