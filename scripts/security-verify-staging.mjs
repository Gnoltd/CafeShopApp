#!/usr/bin/env node
/**
 * PhaDinCafe Live Security Verification Suite (Staging / Local ONLY)
 *
 * Runs 10 non-destructive defensive verification checks against a staging or
 * local Cloudflare Workers deployment to prove all P0/P1 security fixes and
 * Cloudflare Turnstile controls hold end-to-end on real infrastructure.
 *
 * Safety guard: refuses production hosts unconditionally.
 */

const BLOCKED_PROD_HOSTS = new Set([
  "app.phadincafe.workers.dev",
  "phadincafe.vercel.app",
  "phadincafe.vn",
  "www.phadincafe.vn",
])

function parseArgs(argv) {
  const args = {
    url: "https://staging.phadincafe.workers.dev",
    qrToken: "",
    allowStaging: false,
  }
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--url" && argv[i + 1]) {
      args.url = argv[++i].replace(/\/$/, "")
    } else if (argv[i] === "--qr-token" && argv[i + 1]) {
      args.qrToken = argv[++i].trim()
    } else if (argv[i] === "--allow-staging") {
      args.allowStaging = true
    }
  }
  return args
}

function assertSafeTarget(baseUrl, allowStaging) {
  const parsed = new URL(baseUrl)
  const host = parsed.hostname.toLowerCase()
  if (BLOCKED_PROD_HOSTS.has(host)) {
    throw new Error(`Refusing security verification against production host: ${host}`)
  }
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1"
  if (!isLocal && !allowStaging) {
    throw new Error(`Non-local host "${host}" requires --allow-staging`)
  }
}

async function main() {
  const cfg = parseArgs(process.argv)
  assertSafeTarget(cfg.url, cfg.allowStaging)

  const report = []
  function record(id, name, pass, details) {
    report.push({ id, name, status: pass ? "PASS" : "FAIL", details })
  }

  // T-01: Cloudflare Turnstile Fail-Closed Enforcement on POST /api/auth/login
  {
    const missing = await fetch(`${cfg.url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@phadincafe.vn", password: "wrong" }),
    })
    const oversized = await fetch(`${cfg.url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@phadincafe.vn",
        password: "wrong",
        turnstileToken: "x".repeat(2049),
      }),
    })
    const fakeTok = await fetch(`${cfg.url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@phadincafe.vn",
        password: "wrong",
        turnstileToken: "XXXX.DUMMY.TOKEN.XXXX",
      }),
    })
    const pass = missing.status === 403 && oversized.status === 403 && fakeTok.status === 403
    record("T-01", "Cloudflare Turnstile fail-closed trên /api/auth/login", pass, {
      missingTokenStatus: missing.status,
      oversizedTokenStatus: oversized.status,
      invalidTokenLiveSiteverifyStatus: fakeTok.status,
    })
  }

  // T-02: Security Headers, Unique CSP Nonce & No X-Powered-By
  {
    const r1 = await fetch(`${cfg.url}/vi/login`)
    const r2 = await fetch(`${cfg.url}/vi/login`)
    const csp1 = r1.headers.get("content-security-policy") || ""
    const csp2 = r2.headers.get("content-security-policy") || ""
    const nonce1 = csp1.match(/'nonce-([^']+)'/)?.[1] || ""
    const nonce2 = csp2.match(/'nonce-([^']+)'/)?.[1] || ""
    const apiRes = await fetch(`${cfg.url}/api/menu`)

    const pass =
      Boolean(nonce1) &&
      Boolean(nonce2) &&
      nonce1 !== nonce2 &&
      csp1.includes("'strict-dynamic'") &&
      csp1.includes("frame-src 'self' https://challenges.cloudflare.com") &&
      csp1.includes("frame-ancestors 'none'") &&
      csp1.includes("object-src 'none'") &&
      !r1.headers.has("x-powered-by") &&
      r1.headers.get("x-frame-options") === "DENY" &&
      r1.headers.get("x-content-type-options") === "nosniff" &&
      Boolean(r1.headers.get("strict-transport-security")) &&
      Boolean(apiRes.headers.get("strict-transport-security")) &&
      apiRes.headers.get("x-frame-options") === "DENY" &&
      apiRes.headers.get("x-content-type-options") === "nosniff"

    record("T-02", "CSP Nonce động, Security Headers trên cả Page và /api/*", pass, {
      noncesUnique: Boolean(nonce1 && nonce2 && nonce1 !== nonce2),
      noXPoweredBy: !r1.headers.has("x-powered-by"),
      hasFrameAncestorsNone: csp1.includes("frame-ancestors 'none'"),
      hasTurnstileFrameSrc: csp1.includes("frame-src 'self' https://challenges.cloudflare.com"),
      apiHasHstsAndXfo:
        Boolean(apiRes.headers.get("strict-transport-security")) &&
        apiRes.headers.get("x-frame-options") === "DENY",
    })
  }

  // T-03: Middleware Role Gate & X-Resolved-Role Header Spoofing + Extension Bypass Regression
  {
    const paths = [
      "/vi/staff/orders",
      "/vi/staff/tables",
      "/vi/admin/menu",
      "/vi/admin/staff",
      "/vi/admin/settings",
      "/vi/admin/revenue",
      "/vi/staff/orders/history/abc.png",
    ]
    const results = {}
    let allBlocked = true
    for (const p of paths) {
      const res = await fetch(`${cfg.url}${p}`, {
        redirect: "manual",
        headers: { "X-Resolved-Role": "admin" },
      })
      const loc = res.headers.get("location") || ""
      results[p] = { status: res.status, location: loc }
      if (res.status !== 307 || !loc.endsWith("/login")) {
        allBlocked = false
      }
    }
    record("T-03", "Chặn giả mạo X-Resolved-Role: admin & bypass đuôi .png", allBlocked, results)
  }

  // T-04: Privileged Staff & Admin API Authorization Matrix (No Cookie & Forged Cookie)
  {
    const endpoints = [
      ["GET", "/api/staff/kds/orders"],
      ["GET", "/api/staff/tables"],
      ["POST", "/api/staff/tables"],
      ["POST", "/api/staff/kds/recall"],
      ["POST", "/api/staff/kds/serve"],
      ["GET", "/api/admin/staff"],
      ["POST", "/api/admin/staff"],
      ["GET", "/api/admin/menu/items"],
      ["POST", "/api/admin/menu/upload"],
      ["PATCH", "/api/admin/settings"],
      ["GET", "/api/admin/revenue?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z"],
    ]
    const matrix = {}
    let all401 = true
    for (const [method, path] of endpoints) {
      const noCookie = await fetch(`${cfg.url}${path}`, { method })
      const forgedCookie = await fetch(`${cfg.url}${path}`, {
        method,
        headers: { cookie: "phadincafe_session=forged-invalid-token-0123456789abcdef" },
      })
      matrix[`${method} ${path.split("?")[0]}`] = {
        noCookie: noCookie.status,
        forgedCookie: forgedCookie.status,
      }
      if (noCookie.status !== 401 || forgedCookie.status !== 401) {
        all401 = false
      }
    }
    record("T-04", "Chặn 100% API /api/staff/* & /api/admin/* khi thiếu/giả cookie", all401, matrix)
  }

  // T-05: IDOR & Predictable Table UUID Probing
  {
    const idorPost = await fetch(`${cfg.url}/api/table/invalid-token-probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableId: "t1000001-0000-4000-8000-000000000001" }),
    })
    const uuidAsToken = await fetch(`${cfg.url}/api/table/t1000001-0000-4000-8000-000000000001`)
    const pass = idorPost.status === 404 && uuidAsToken.status === 404
    record("T-05", "Chặn IDOR POST /api/table/[qr] & dò UUID bàn làm QR token", pass, {
      idorPostStatus: idorPost.status,
      uuidAsTokenStatus: uuidAsToken.status,
    })
  }

  // T-06: CSWSH Origin Guard & Unauthenticated WebSocket Realtime Endpoint
  {
    const crossOrigin = await fetch(`${cfg.url}/api/realtime/ops`, {
      headers: { Origin: "https://evil.example" },
    })
    const noCookie = await fetch(`${cfg.url}/api/realtime/ops`, {
      headers: { Origin: cfg.url },
    })
    const forgedCookie = await fetch(`${cfg.url}/api/realtime/ops`, {
      headers: {
        Origin: cfg.url,
        cookie: "phadincafe_session=forged-ws-token-abcdef",
      },
    })
    const pass =
      crossOrigin.status === 403 && noCookie.status === 401 && forgedCookie.status === 401
    record("T-06", "Chặn CSWSH Cross-Origin & WebSocket trái phép trên /api/realtime/ops", pass, {
      crossOriginStatus: crossOrigin.status,
      sameOriginNoCookieStatus: noCookie.status,
      sameOriginForgedCookieStatus: forgedCookie.status,
    })
  }

  // T-07: Path Traversal on /api/media/[...key]
  {
    const traversal1 = await fetch(`${cfg.url}/api/media/..%2F..%2Fetc%2Fpasswd`)
    const traversal2 = await fetch(`${cfg.url}/api/media/.env`)
    const traversal3 = await fetch(`${cfg.url}/api/media/menu/bad$name.png`)
    const pass =
      [400, 404].includes(traversal1.status) &&
      [400, 404].includes(traversal2.status) &&
      traversal3.status === 400
    record("T-07", "Chặn Path Traversal & ký tự lạ trên /api/media/[...key]", pass, {
      encodedDotDot: traversal1.status,
      dotEnv: traversal2.status,
      invalidChars: traversal3.status,
    })
  }

  // T-08: SQL Injection Parameterization & Price/Quantity Tampering Checks
  {
    const sqli1 = await fetch(`${cfg.url}/api/table/${encodeURIComponent("' OR '1'='1")}/session`)
    const sqli2 = await fetch(
      `${cfg.url}/api/table/${encodeURIComponent("1; DROP TABLE tables;--")}/session`
    )

    let tamperDetails = { skipped: true }
    let tamperPass = true
    if (cfg.qrToken) {
      const menu = await (await fetch(`${cfg.url}/api/menu`)).json()
      const item = menu.items?.[0]
      if (item) {
        const negQty = await fetch(`${cfg.url}/api/table/${cfg.qrToken}/cart`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ menuItemId: item.id, quantity: -5 }),
        })
        const overQty = await fetch(`${cfg.url}/api/table/${cfg.qrToken}/cart`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ menuItemId: item.id, quantity: 500 }),
        })
        // Attempt client-side unitPrice tampering (must be ignored; server computes real basePrice)
        const fakePriceRes = await fetch(`${cfg.url}/api/table/${cfg.qrToken}/cart`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            menuItemId: item.id,
            sizeId: item.sizes?.[0]?.id ?? null,
            modifierIds: [],
            unitPrice: 1,
            price: 1,
            note: "sec-test-price-tamper",
            quantity: 1,
          }),
        })
        const session = await (await fetch(`${cfg.url}/api/table/${cfg.qrToken}/session`)).json()
        const line = (session.cartItems || []).find((c) => c.note === "sec-test-price-tamper")
        const expectedPrice = item.basePrice + (item.sizes?.[0]?.priceDelta ?? 0)
        tamperPass =
          negQty.status === 400 &&
          overQty.status === 400 &&
          fakePriceRes.status === 201 &&
          line?.unitPrice === expectedPrice
        tamperDetails = {
          negQtyStatus: negQty.status,
          overQtyStatus: overQty.status,
          serverComputedPrice: line?.unitPrice,
          expectedPrice,
        }
      }
    }

    const pass = sqli1.status === 404 && sqli2.status === 404 && tamperPass
    record("T-08", "Chống SQL Injection & chặn giả mạo giá/số lượng từ client", pass, {
      sqli1Status: sqli1.status,
      sqli2Status: sqli2.status,
      tamper: tamperDetails,
    })
  }

  // T-09: Concurrent Place-Round Race Condition on Live Remote D1
  if (cfg.qrToken) {
    const [r1, r2, r3] = await Promise.all([
      fetch(`${cfg.url}/api/table/${cfg.qrToken}/round`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: crypto.randomUUID() }),
      }),
      fetch(`${cfg.url}/api/table/${cfg.qrToken}/round`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: crypto.randomUUID() }),
      }),
      fetch(`${cfg.url}/api/table/${cfg.qrToken}/round`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: crypto.randomUUID() }),
      }),
    ])
    const statuses = [r1.status, r2.status, r3.status].sort()
    const createdCount = statuses.filter((s) => s === 201).length
    const emptyCount = statuses.filter((s) => s === 400).length
    const pass = createdCount === 1 && emptyCount === 2
    record("T-09", "Chống Race Condition đặt trùng đơn (3 request đồng thời trên D1 thật)", pass, {
      statuses,
      createdCount,
      rejectedAsEmptyCart: emptyCount,
    })
  }

  // T-10: Sliding-Window Rate Limit Verification on Live Staging (/abandon limit = 15/min)
  if (cfg.qrToken) {
    const statuses = []
    let retryAfter = null
    for (let i = 0; i < 16; i++) {
      const res = await fetch(`${cfg.url}/api/table/${cfg.qrToken}/abandon`, {
        method: "POST",
      })
      statuses.push(res.status)
      if (res.status === 429) {
        retryAfter = res.headers.get("retry-after")
      }
    }
    const allowedCount = statuses.filter((s) => s === 200).length
    const rateLimitedCount = statuses.filter((s) => s === 429).length
    const pass = allowedCount === 15 && rateLimitedCount === 1 && Number(retryAfter) > 0
    record("T-10", "Rate Limit sliding-window trên API khách (/abandon 15 req/phút → 429)", pass, {
      allowedCount,
      rateLimitedCount,
      retryAfterSeconds: retryAfter,
    })
  }

  const passed = report.filter((r) => r.status === "PASS").length
  const failed = report.filter((r) => r.status === "FAIL").length
  console.log(JSON.stringify({ target: cfg.url, passed, failed, total: report.length, report }, null, 2))
  if (failed > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
