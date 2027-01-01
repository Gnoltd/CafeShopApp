import type { ReactNode } from "react"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LoginForm } from "./login-form"

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  push: vi.fn(),
}))

vi.mock("next/script", () => ({
  default: ({ onReady }: { onReady?: () => void }) => {
    if (onReady) queueMicrotask(onReady)
    return null
  },
}))

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}))

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock("@/lib/api/staff-adapter", () => ({
  loginWithCloudflareAuth: (...args: unknown[]) => mocks.login(...args),
}))

describe("LoginForm", () => {
  beforeEach(() => {
    mocks.login.mockReset()
    mocks.push.mockReset()
  })

  afterEach(() => {
    delete window.turnstile
  })

  it("signs in with the entered email/password", async () => {
    mocks.login.mockResolvedValue({ user: { id: "u1", role: "staff" } })
    const user = userEvent.setup()
    render(<LoginForm />)

    await user.type(screen.getByLabelText("Auth.emailLabel"), "staff@example.com")
    await user.type(screen.getByLabelText("Auth.passwordLabel"), "s3cret-pass")
    await user.click(screen.getByRole("button", { name: "Auth.login" }))

    expect(mocks.login).toHaveBeenCalledWith("staff@example.com", "s3cret-pass", undefined)
    expect(mocks.push).toHaveBeenCalledWith("/staff/orders")
  })

  it("shows a recoverable error and re-enables submit when sign-in fails", async () => {
    mocks.login.mockRejectedValue(new Error("invalid credentials"))
    const user = userEvent.setup()
    render(<LoginForm />)

    await user.type(screen.getByLabelText("Auth.emailLabel"), "staff@example.com")
    await user.type(screen.getByLabelText("Auth.passwordLabel"), "wrong-pass")
    const button = screen.getByRole("button", { name: "Auth.login" })
    await user.click(button)

    expect(await screen.findByRole("alert")).toHaveTextContent("Auth.loginError: invalid credentials")
    expect(button).toBeEnabled()
  })

  it("gates submission on Cloudflare Turnstile token and resets widget after submit", async () => {
    let capturedCallback: ((token: string) => void) | undefined
    const resetMock = vi.fn()
    const removeMock = vi.fn()
    window.turnstile = {
      render: vi.fn((_el, opts) => {
        capturedCallback = opts.callback
        return "widget-login-1"
      }),
      reset: resetMock,
      remove: removeMock,
    }

    mocks.login.mockRejectedValue(new Error("bad pass"))
    const user = userEvent.setup()
    render(<LoginForm turnstileSiteKey="1x00000000000000000000AA" />)

    const button = screen.getByRole("button", { name: "Auth.login" })
    expect(button).toBeDisabled()
    expect(window.turnstile.render).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        sitekey: "1x00000000000000000000AA",
        action: "login",
      })
    )

    act(() => {
      capturedCallback?.("cf-turnstile-tok-1")
    })
    expect(button).toBeEnabled()

    await user.type(screen.getByLabelText("Auth.emailLabel"), "admin@phadincafe.vn")
    await user.type(screen.getByLabelText("Auth.passwordLabel"), "wrong-pass")
    await user.click(button)

    expect(mocks.login).toHaveBeenCalledWith("admin@phadincafe.vn", "wrong-pass", "cf-turnstile-tok-1")
    expect(resetMock).toHaveBeenCalledWith("widget-login-1")
  })
})
