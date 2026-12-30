import { getTranslations } from "next-intl/server"
import { RevenueReport } from "@/components/admin/revenue-report"

// manager|admin via the /admin layout gate (lib/roles.ts ROUTE_POLICIES).
export default async function RevenuePage() {
  const t = await getTranslations("AdminRevenue")
  return (
    <>
      <h1 className="sr-only">{t("title")}</h1>
      <RevenueReport />
    </>
  )
}
