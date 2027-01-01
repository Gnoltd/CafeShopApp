export {
  AUTH_REQUIRED_EXACT_PATHS,
  ROUTE_POLICIES,
  canAccessRoute,
  resolveRedirect,
} from "@/lib/roles"

/** Splits a locale-prefixed pathname (e.g. "/vi/staff/orders") into its locale and the rest ("/staff/orders"). */
export function splitLocaleFromPathname(pathname: string): { locale: string; rest: string } {
  const segments = pathname.split("/")
  const locale = segments[1]
  const rest = "/" + segments.slice(2).join("/")
  return { locale, rest: rest === "/" ? "/" : rest.replace(/\/+$/, "") || "/" }
}

