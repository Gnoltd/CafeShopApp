import { redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { StaffAccounts } from "@/components/admin/staff-accounts"
import { getServerRole } from "@/lib/get-server-role"
import { resolveRedirect } from "@/lib/roles"

export default async function StaffAccountsPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  // Defense-in-depth matching AdminLayout: AdminLayout allows manager|admin
  // (for /admin/menu), whereas /admin/staff is admin-only. Resolve role
  // server-side independently of middleware headers.
  const role = await getServerRole()

  const redirectPath = resolveRedirect("/admin/staff", role)
  if (redirectPath) {
    redirect(`/${locale}${redirectPath}`)
  }

  const t = await getTranslations("Admin")
  return (
    <>
      <h1 className="sr-only">{t("staffTitle")}</h1>
      <StaffAccounts />
    </>
  )
}
