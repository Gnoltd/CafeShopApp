"use client"

import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"
import { Link, usePathname } from "@/i18n/navigation"
import { getOperationsNavItems } from "@/lib/roles"
import { useHeaderActionsClearance } from "@/hooks/useHeaderActionsClearance"
import { BookOpen, Coffee, LayoutGrid, ReceiptText, Settings, Users, type LucideIcon, ChartColumn } from "lucide-react"

const NAV_ICONS: Record<string, LucideIcon> = {
  "/staff/orders": ReceiptText,
  "/staff/tables": LayoutGrid,
  "/admin/menu": BookOpen,
  "/admin/revenue": ChartColumn,
  "/admin/staff": Users,
  "/admin/settings": Settings,
}

// Operations switcher shared by /staff/orders (KDS) and /staff/tables.
// Tabs and admin-page links come from the unified route authorization policy
// so plain staff see KDS + Tables, managers also see Menu, and admins see all.
function OperationsTabSwitcher({ pathname, role, className }: { pathname: string; role: string | null; className?: string }) {
  const tNav = useTranslations("Nav")
  const navItems = getOperationsNavItems(role)

  return (
    <nav aria-label={tNav("operationsNav")} className={cn("relative", className)}>
      <div className="flex items-center gap-2 overflow-x-auto pt-0.5 pb-1.5 pr-6 [scrollbar-width:none] md:pr-1">
      {navItems.map(({ href, labelKey }) => {
        const isActive = pathname === href
        const Icon = NAV_ICONS[href]
        return (
          <Link
            key={href}
            href={href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              // Same chip styling as SegmentedControl's "chips" variant (customer menu).
              "nb-border nb-press inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm font-bold transition-colors",
              isActive ? "nb-shadow-sm bg-primary text-primary-foreground" : "bg-muted text-card-foreground hover:bg-accent/40"
            )}
          >
            {Icon && <Icon className="h-4 w-4 md:hidden" aria-hidden />}
            {tNav(labelKey)}
          </Link>
        )
      })}
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent md:hidden" />
    </nav>
  )
}

export function StaffOrdersLayoutClient({
  children,
  role,
}: {
  children: React.ReactNode
  role: string | null
}) {
  const pathname = usePathname()
  const tBrand = useTranslations("Brand")
  const tNav = useTranslations("Nav")
  // #header-actions-stack (role badge + ⚙) is fixed top-right over this bar.
  const actionsClearance = useHeaderActionsClearance()

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="z-30 shrink-0 border-b-2 border-ink bg-background">
        <div className="flex min-h-[60px] flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-2.5">
          <Link href="/" aria-label={tNav("guestHome")} title={tNav("guestHome")} className="flex min-w-0 flex-1 items-center gap-2 md:flex-none">
            <span className="nb-border-sm nb-shadow-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Coffee className="h-5 w-5" aria-hidden />
            </span>
            <span className="truncate text-xl font-extrabold tracking-tight text-primary md:text-2xl">{tBrand("name")}</span>
          </Link>
          {/* Reserves room for the fixed #header-actions-stack on the brand row only,
              so the phone's wrapped nav row below keeps the full width. */}
          <div aria-hidden className="shrink-0 md:order-last" style={{ width: Math.max(0, actionsClearance - 16) }} />
          <OperationsTabSwitcher
            pathname={pathname}
            role={role}
            className="w-full md:w-auto md:min-w-0 md:flex-1"
          />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  )
}
