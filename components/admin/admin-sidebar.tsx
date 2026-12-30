"use client"

import { AnimatePresence } from "framer-motion"
import { useTranslations } from "next-intl"
import { Coffee, type LucideIcon } from "lucide-react"
import { Link, usePathname } from "@/i18n/navigation"
import { cn } from "@/lib/utils"
import { SideDrawer } from "@/components/motion/side-drawer"
import { DialogTitle } from "@/components/ui/dialog"
import { getAdminNavItems, getAdminExternalNavItems } from "@/components/admin/admin-nav-items"

function AdminNavLink({
  href,
  label,
  icon: Icon,
  isActive,
  onNavigate,
}: {
  href: string
  label: string
  icon: LucideIcon
  isActive: boolean
  onNavigate?: () => void
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className={cn(
        "nb-border-sm flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-bold transition-colors",
        isActive ? "border-ink bg-primary text-primary-foreground" : "border-transparent text-muted-foreground hover:bg-muted hover:text-card-foreground"
      )}
    >
      <Icon className="h-5 w-5" />
      {label}
    </Link>
  )
}

function AdminNavContent({ onNavigate, role }: { onNavigate?: () => void; role: string | null }) {
  const tBrand = useTranslations("Brand")
  const tNav = useTranslations("Nav")
  const pathname = usePathname()
  const navItems = getAdminNavItems(role)
  const externalNavItems = getAdminExternalNavItems(role)

  return (
    <>
      <Link href="/" className="mb-6 flex items-center gap-3 px-2 py-2" onClick={onNavigate}>
        <div className="nb-border-sm nb-shadow-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Coffee className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-xl font-bold leading-tight text-primary">{tBrand("name")}</p>
          <p className="truncate text-xs text-muted-foreground">{tNav("adminSubtitle")}</p>
        </div>
      </Link>
      <nav className="space-y-2">
        {navItems.map(({ href, labelKey, icon }) => (
          <AdminNavLink
            key={href}
            href={href}
            label={tNav(labelKey)}
            icon={icon}
            isActive={pathname === href}
            onNavigate={onNavigate}
          />
        ))}
      </nav>
      {externalNavItems.length > 0 && (
        <nav className="mt-4 space-y-1 border-t-2 border-border pt-4">
          {externalNavItems.map(({ href, labelKey, icon }) => (
            <AdminNavLink
              key={href}
              href={href}
              label={tNav(labelKey)}
              icon={icon}
              isActive={pathname === href}
              onNavigate={onNavigate}
            />
          ))}
        </nav>
      )}
    </>
  )
}

export function AdminSidebar({
  open,
  onClose,
  role,
}: {
  open: boolean
  onClose: () => void
  role: string | null
}) {
  const tDialog = useTranslations("Dialog")

  return (
    <>
      <aside className="hidden w-64 shrink-0 flex-col overflow-y-auto border-r-2 border-ink bg-muted/60 p-4 md:flex">
        <AdminNavContent role={role} />
      </aside>
      <AnimatePresence>
        {open && (
          <SideDrawer key="admin-side-drawer" onClose={onClose}>
            {/* The drawer is a modal dialog and needs an accessible name;
                the visible chrome is the nav list itself, so the title is
                screen-reader only rather than drawn. */}
            <DialogTitle className="sr-only">{tDialog("navigation")}</DialogTitle>
            <div className="flex h-full flex-col overflow-y-auto p-4">
              <AdminNavContent onNavigate={onClose} role={role} />
            </div>
          </SideDrawer>
        )}
      </AnimatePresence>
    </>
  )
}
