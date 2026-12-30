import { redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { SettingsView } from "@/components/admin/settings-view"
import { getServerRole } from "@/lib/get-server-role"
import { resolveRedirect } from "@/lib/roles"

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  // Defense-in-depth matching AdminLayout: AdminLayout allows manager|admin
  // (for /admin/menu), whereas /admin/settings is admin-only. Resolve role
  // server-side independently of middleware headers.
  const role = await getServerRole()

  const redirectPath = resolveRedirect("/admin/settings", role)
  if (redirectPath) {
    redirect(`/${locale}${redirectPath}`)
  }

  const t = await getTranslations("Admin")
  return (
    <>
      <h1 className="sr-only">{t("settingsTitle")}</h1>
      <SettingsView />
    </>
  )
}
