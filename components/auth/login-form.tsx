"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import Script from "next/script"
import { useLocale, useTranslations } from "next-intl"
import { Coffee, Mail, Eye, EyeOff } from "lucide-react"
import { useRouter } from "@/i18n/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { readInitialTheme } from "@/hooks/useTheme"
import { createClient } from "@/lib/supabase/client"
import { getCurrentRole } from "@/lib/get-current-role"
import { ROLE_HOME } from "@/lib/roles"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { loginWithCloudflareAuth } from "@/lib/api/staff-adapter"

type TurnstileWidgetId = string

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string
      action: string
      theme?: "light" | "dark" | "auto"
      size?: "normal" | "compact" | "flexible"
      appearance?: "always" | "execute" | "interaction-only"
      language?: string
      callback: (token: string) => void
      "expired-callback"?: () => void
      "error-callback"?: () => void
    }
  ) => TurnstileWidgetId
  reset: (widgetId: TurnstileWidgetId) => void
  remove?: (widgetId: TurnstileWidgetId) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

export type LoginFormProps = {
  nonce?: string
  turnstileSiteKey?: string
}

function AuthLayoutWrapper({ children }: { children: React.ReactNode }) {
  const tBrand = useTranslations("Brand")
  const t = useTranslations("Auth")
  return (
    <div className="mx-auto w-full max-w-sm px-4 md:max-w-4xl md:px-0">
      <div className="flex overflow-hidden md:rounded-2xl md:border-2 md:border-ink md:bg-card md:shadow-[4px_4px_0_var(--ink)]">
        {/* Left Column: Brand decorative artwork (desktop only) */}
        <div className="hidden md:flex flex-1 flex-col justify-between bg-gradient-to-br from-primary to-secondary p-8 text-primary-foreground min-h-[500px]">
          <div className="flex items-center gap-2">
            <Coffee className="h-6 w-6" />
            <span className="text-lg font-bold">{tBrand("name")}</span>
          </div>
          <div className="space-y-2">
            <h2 className="text-3xl font-extrabold tracking-tight leading-tight">
              {tBrand("tagline")}
            </h2>
            <p className="text-sm opacity-80">
              {t("artworkBody")}
            </p>
          </div>
          <div className="text-xs opacity-60">
            &copy; {new Date().getFullYear()} {tBrand("name")}. {t("artworkRights")}
          </div>
        </div>

        {/* Right Column: Active Form content */}
        <div className="flex-1 flex flex-col justify-center px-4 py-8 md:px-12 md:py-12 md:max-w-md w-full">
          {children}
        </div>
      </div>
    </div>
  )
}

export function LoginForm({ nonce, turnstileSiteKey }: LoginFormProps = {}) {
  const t = useTranslations("Auth")
  const locale = useLocale()
  const router = useRouter()
  const effectiveSiteKey = (
    turnstileSiteKey ??
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ??
    ""
  ).trim()
  const isTurnstileEnabled = effectiveSiteKey.length > 0

  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [turnstileToken, setTurnstileToken] = useState("")
  const [turnstileNotice, setTurnstileNotice] = useState<string | null>(null)

  const turnstileContainerRef = useRef<HTMLDivElement>(null)
  const loginWidgetIdRef = useRef<TurnstileWidgetId | null>(null)

  const renderTurnstile = useCallback(() => {
    if (
      !isTurnstileEnabled ||
      !turnstileContainerRef.current ||
      loginWidgetIdRef.current !== null ||
      !window.turnstile
    ) {
      return
    }
    loginWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
      sitekey: effectiveSiteKey,
      action: "login",
      theme: readInitialTheme(),
      size: "flexible",
      appearance: "interaction-only",
      language: locale,
      callback: (token: string) => {
        setTurnstileToken(token)
        setTurnstileNotice(null)
      },
      "expired-callback": () => {
        setTurnstileToken("")
        setTurnstileNotice(t("turnstileExpired"))
      },
      "error-callback": () => {
        setTurnstileToken("")
        setTurnstileNotice(t("turnstileError"))
      },
    })
  }, [effectiveSiteKey, isTurnstileEnabled, locale, t])

  useEffect(() => {
    renderTurnstile()
    return () => {
      if (loginWidgetIdRef.current !== null) {
        window.turnstile?.remove?.(loginWidgetIdRef.current)
        loginWidgetIdRef.current = null
      }
    }
  }, [renderTurnstile])

  function resetTurnstileWidget() {
    if (loginWidgetIdRef.current !== null) {
      window.turnstile?.reset(loginWidgetIdRef.current)
    }
    setTurnstileToken("")
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (isTurnstileEnabled && !turnstileToken) {
      setError(t("turnstileRequired"))
      return
    }

    setLoading(true)

    try {
      if (isCloudflareD1Backend()) {
        const { user } = await loginWithCloudflareAuth(
          email,
          password,
          isTurnstileEnabled ? turnstileToken : undefined
        )
        router.push(ROLE_HOME[user.role ?? "customer"] ?? "/menu")
        return
      }

      const supabase = createClient()
      const { data, error: signInError } = await supabase.auth.signInWithPassword(
        isTurnstileEnabled
          ? { email, password, options: { captchaToken: turnstileToken } }
          : { email, password }
      )

      if (signInError) {
        setLoading(false)
        setError(signInError.message)
        return
      }

      const role = data.user ? await getCurrentRole(supabase) : null
      router.push(ROLE_HOME[role ?? "customer"] ?? "/menu")
    } catch (err) {
      setLoading(false)
      setError(err instanceof Error ? err.message : t("loginError"))
    } finally {
      if (isTurnstileEnabled) {
        resetTurnstileWidget()
      }
    }
  }

  return (
    <AuthLayoutWrapper>
      {isTurnstileEnabled && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="afterInteractive"
          nonce={nonce}
          onReady={renderTurnstile}
        />
      )}
      <div>
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/15">
            <Coffee className="h-8 w-8 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-card-foreground">{t("login")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("welcomeBack")}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="login-email" className="block px-1 text-xs font-medium text-muted-foreground">
              {t("emailLabel")}
            </label>
            <div className="relative">
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("emailPlaceholder")}
                className="h-12 rounded-xl pr-10"
              />
              <Mail className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-password" className="block px-1 text-xs font-medium text-muted-foreground">
              {t("passwordLabel")}
            </label>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("passwordPlaceholder")}
                className="h-12 rounded-xl pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? t("hidePassword") : t("showPassword")}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-r-xl text-muted-foreground hover:text-primary"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {isTurnstileEnabled && (
            <div className="empty:hidden space-y-1.5">
              <div
                ref={turnstileContainerRef}
                data-testid="turnstile-widget"
                aria-label={t("turnstileLabel")}
                className="w-full overflow-hidden rounded-xl"
              />
              {turnstileNotice && (
                <p role="status" className="text-center text-xs text-warn">
                  {turnstileNotice}
                </p>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {t("loginError")}: {error}
            </p>
          )}

          <Button
            type="submit"
            disabled={loading || (isTurnstileEnabled && !turnstileToken)}
            className="h-12 w-full rounded-xl text-base font-bold"
          >
            {loading ? t("loggingIn") : t("login")}
          </Button>
        </form>
      </div>
    </AuthLayoutWrapper>
  )
}
