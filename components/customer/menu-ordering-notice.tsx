"use client"

import { useTranslations } from "next-intl"
import { ScanQrButton } from "@/components/customer/scan-qr-button"

export function MenuOrderingNotice() {
  const t = useTranslations("Menu")
  return (
    <section className="nb-border nb-shadow mb-6 flex flex-col gap-4 rounded-xl bg-muted p-4 sm:flex-row sm:items-center sm:justify-between md:mb-8 md:gap-6 md:p-8">
      <div className="space-y-1.5">
        <h2 className="text-lg font-bold text-card-foreground md:text-2xl">{t("browseTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("browseHelp")}</p>
      </div>
      <div className="shrink-0 sm:w-auto"><ScanQrButton className="sm:w-auto sm:px-6" /></div>
    </section>
  )
}
