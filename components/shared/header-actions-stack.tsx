"use client"

import { usePathname } from "@/i18n/navigation"
import { RoleBadge } from "@/components/shared/role-badge"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { LanguageSwitcher } from "@/components/shared/language-switcher"
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Home, LogIn, Settings2 } from "lucide-react"
import { Link } from "@/i18n/navigation"
import { DialogRoot, DialogPortal, DialogBackdrop, DialogViewport, DialogPopup, DialogTitle, DialogClose } from "@/components/ui/dialog"

/** ⚙ button + preferences dialog (language, theme, role, staff login for guests). */
function PreferencesButton({ role, className }: { role: string | null; className?: string }) {
  const [open, setOpen] = useState(false)
  const t = useTranslations("Menu")
  const tRole = useTranslations("RoleNav")
  const tNav = useTranslations("Nav")
  const isGuest = !role || role === "customer"
  return (
    <div className={className}>
      <button
        type="button"
        aria-label={t("preferences")}
        onClick={() => setOpen(true)}
        className="nb-border-sm nb-shadow-sm nb-press-sm flex size-11 items-center justify-center rounded-full bg-card text-foreground"
      >
        <Settings2 className="size-5" />
      </button>
      <DialogRoot open={open} onOpenChange={setOpen}>
        <DialogPortal><DialogBackdrop /><DialogViewport><DialogPopup className="p-6">
          <DialogTitle>{t("preferences")}</DialogTitle>
          <div className="mt-6 flex flex-wrap items-center gap-4"><LanguageSwitcher /><ThemeToggle /><RoleBadge role={role} /></div>
          {/* Staff entry lives here, one tap deep, so walk-in guests don't see it on the page itself. */}
          {isGuest && (
            <Link href="/login" onClick={() => setOpen(false)} className="mt-6 flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold text-secondary hover:bg-muted">
              <LogIn className="size-4" aria-hidden />
              {tRole("staffLogin")}
            </Link>
          )}
          {!isGuest && (
            <Link href="/" onClick={() => setOpen(false)} className="mt-6 flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold text-secondary hover:bg-muted">
              <Home className="size-4" aria-hidden />
              {tNav("guestHome")}
            </Link>
          )}
          <DialogClose className="mt-2 min-h-11 w-full rounded-lg border border-border px-4" aria-label={t("closePreferences")}>{t("closePreferences")}</DialogClose>
        </DialogPopup></DialogViewport></DialogPortal>
      </DialogRoot>
    </div>
  )
}

export function HeaderActionsStack({ role }: { role: string | null }) {
  const pathname = usePathname()
  if (!pathname.startsWith("/staff") && !pathname.startsWith("/admin")) {
    return (
      <div id="header-actions-stack" className="fixed top-1 right-4 z-50 flex items-center gap-2 md:top-2">
        {/* Guests with a scanned table see it right here (renders nothing for a plain guest). */}
        {(!role || role === "customer") && <RoleBadge role={role} />}
        <PreferencesButton role={role} />
      </div>
    )
  }

  // Staff/admin: phones get the single ⚙ (Stitch mobile header); tablet+
  // keeps the inline role badge + theme + language controls.
  // top-1 on mobile / top-3 from md up keeps the 44-52px controls inside
  // the 56px (mobile) / 64px (desktop) header frames.
  return (
    <div id="header-actions-stack" className="fixed top-2 right-4 z-50 flex items-center gap-2 md:top-3">
      <PreferencesButton role={role} className="md:hidden" />
      <div className="hidden items-center gap-2 md:flex">
        <RoleBadge role={role} />
        <ThemeToggle />
        <LanguageSwitcher />
      </div>
    </div>
  )
}
