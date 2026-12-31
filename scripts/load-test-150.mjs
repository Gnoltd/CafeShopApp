#!/usr/bin/env node
/**
 * PhaDinCafe Load Test Harness (100–150 Concurrent Virtual Devices)
 *
 * Zero-dependency Node.js 20+ load generator modelling realistic dine-in café
 * concurrency against a local Cloudflare Workers (`cf:preview` / `wrangler dev`)
 * or staging instance:
 *   - 60% Dine-in Table Guests (SSR + menu + 3s session poll + cart/round mutations)
 *   - 25% Walk-in Menu Browsers (/vi, /vi/menu, /api/menu, /api/settings, images)
 *   - 10% QR Arrival Spike (/vi/table/[qr] + GET /api/table/[qr] + /api/menu)
 *   -  5% Staff KDS / Login checks (/vi/login, or authenticated KDS/Tables if cookie set)
 *
 * Safety guard: refuses production hosts unconditionally.
 *
 * Usage:
 *   node scripts/load-test-150.mjs --url http://127.0.0.1:8787 --vus 150 --duration 45 \
 *     --qr-tokens "tok1,tok2,tok3" [--write-rounds]
 */

import { performance } from "node:perf_hooks"

const BLOCKED_PROD_HOSTS = new Set([
  "app.phadincafe.workers.dev",
  "phadincafe.vercel.app",
  "phadincafe.vn",
  "www.phadincafe.vn",
])

function parseArgs(argv) {
  const args = {
    url: "http://127.0.0.1:8787",
    vus: 150,
    durationSec: 45,
    rampSec: 10,
    pollMs: 3000,
    qrTokens: [],
    staffCookie: "",
    writeCart: true,
    writeRounds: false,
    allowStaging: false,
  }

  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i]
    const next = argv[i + 1]
    if (flag === "--url" && next) {
      args.url = next.replace(/\/$/, "")
      i++
    } else if (flag === "--vus" && next) {
      args.vus = Math.max(1, Math.min(300, Number.parseInt(next, 10) || 150))
      i++
    } else if (flag === "--duration" && next) {
      args.durationSec = Math.max(5, Number.parseInt(next, 10) || 45)
      i++
    } else if (flag === "--ramp" && next) {
      args.rampSec = Math.max(0, Number.parseInt(next, 10) || 10)
      i++
    } else if (flag === "--poll-ms" && next) {
      args.pollMs = Math.max(500, Number.parseInt(next, 10) || 3000)
      i++
    } else if (flag === "--qr-tokens" && next) {
      args.qrTokens = next
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
      i++
    } else if (flag === "--staff-cookie" && next) {
      args.staffCookie = next
      i++
    } else if (flag === "--no-write-cart") {
      args.writeCart = false
    } else if (flag === "--write-rounds") {
      args.writeRounds = true
    } else if (flag === "--allow-staging") {
      args.allowStaging = true
    }
  }
  return args
}

function assertSafeTarget(baseUrl, allowStaging) {
  let parsed
  try {
    parsed = new URL(baseUrl)
  } catch {
    throw new Error(`Invalid --url: ${baseUrl}`)
  }
  const host = parsed.hostname.toLowerCase()
  if (BLOCKED_PROD_HOSTS.has(host)) {
    throw new Error(`Refusing to run load test against production host: ${host}`)
  }
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1"
  if (!isLocal && !allowStaging) {
    throw new Error(
      `Refusing non-local host "${host}" without --allow-staging flag. Only local or staging targets are permitted.`
    )
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, idx)]
}

class MetricsCollector {
  constructor() {
    this.byGroup = new Map()
    this.totalRequests = 0
    this.totalErrors = 0
    this.statusCounts = new Map()
  }

  record(group, durationMs, status, isError) {
    this.totalRequests += 1
    if (isError) this.totalErrors += 1
    const statusKey = String(status)
    this.statusCounts.set(statusKey, (this.statusCounts.get(statusKey) ?? 0) + 1)

    let entry = this.byGroup.get(group)
    if (!entry) {
      entry = { durations: [], ok: 0, err: 0, statuses: new Map() }
      this.byGroup.set(group, entry)
    }
    entry.durations.push(durationMs)
    if (isError) entry.err += 1
    else entry.ok += 1
    entry.statuses.set(statusKey, (entry.statuses.get(statusKey) ?? 0) + 1)
  }

  summarize(elapsedSec) {
    const rows = []
    for (const [group, entry] of this.byGroup.entries()) {
      const sorted = [...entry.durations].sort((a, b) => a - b)
      rows.push({
        group,
        count: sorted.length,
        rps: +(sorted.length / Math.max(elapsedSec, 0.001)).toFixed(2),
        ok: entry.ok,
        err: entry.err,
        p50: +percentile(sorted, 50).toFixed(1),
        p95: +percentile(sorted, 95).toFixed(1),
        p99: +percentile(sorted, 99).toFixed(1),
        max: +(sorted[sorted.length - 1] ?? 0).toFixed(1),
        statuses: Object.fromEntries(entry.statuses.entries()),
      })
    }
    rows.sort((a, b) => b.count - a.count)
    return {
      elapsedSec: +elapsedSec.toFixed(2),
      totalRequests: this.totalRequests,
      totalRps: +(this.totalRequests / Math.max(elapsedSec, 0.001)).toFixed(2),
      totalErrors: this.totalErrors,
      errorRatePct: +((this.totalErrors / Math.max(this.totalRequests, 1)) * 100).toFixed(3),
      statusCounts: Object.fromEntries(this.statusCounts.entries()),
      groups: rows,
    }
  }
}

async function timedFetch(metrics, group, url, init = {}) {
  const start = performance.now()
  try {
    const res = await fetch(url, {
      ...init,
      redirect: "follow",
      signal: AbortSignal.timeout(15_000),
    })
    // Consume response body to measure true end-to-end transfer time.
    const text = await res.text()
    const elapsed = performance.now() - start
    const isError = res.status >= 500
    metrics.record(group, elapsed, res.status, isError)
    return { ok: res.ok, status: res.status, text }
  } catch (err) {
    const elapsed = performance.now() - start
    metrics.record(group, elapsed, "NET_ERR", true)
    return { ok: false, status: 0, text: "", error: String(err) }
  }
}

const SAMPLE_IMAGES = [
  "/images/menu/ca-phe-den-pha-din.jpg",
  "/images/menu/ca-phe-sua.jpg",
  "/images/menu/bac-xiu.jpg",
  "/images/menu/tra-dao-cam-sa.jpg",
  "/images/menu/matcha-latte.jpg",
]

async function runGuestTableDevice(vuId, cfg, metrics, stopAt, catalogItems) {
  const qrToken = cfg.qrTokens[vuId % cfg.qrTokens.length]
  const fakeIp = `10.99.${Math.floor(vuId / 250)}.${(vuId % 250) + 1}`
  const baseHeaders = { "x-forwarded-for": fakeIp }

  // 1. Initial QR landing SSR + table lookup + menu load
  await timedFetch(metrics, "SSR /vi/table/[qr]", `${cfg.url}/vi/table/${qrToken}`, {
    headers: baseHeaders,
  })
  await timedFetch(metrics, "GET /api/table/[qr]", `${cfg.url}/api/table/${qrToken}`, {
    headers: baseHeaders,
  })
  await timedFetch(metrics, "GET /api/menu", `${cfg.url}/api/menu`, {
    headers: baseHeaders,
  })

  let addedItem = false
  let placedRound = false

  while (Date.now() < stopAt) {
    await timedFetch(metrics, "GET /api/table/[qr]/session", `${cfg.url}/api/table/${qrToken}/session`, {
      headers: baseHeaders,
    })

    // Each dine-in device adds 1 drink to the shared table cart once during the session.
    if (cfg.writeCart && !addedItem && catalogItems.length > 0 && Date.now() < stopAt) {
      const item = catalogItems[vuId % catalogItems.length]
      await timedFetch(metrics, "POST /api/table/[qr]/cart", `${cfg.url}/api/table/${qrToken}/cart`, {
        method: "POST",
        headers: { ...baseHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          menuItemId: item.id,
          sizeId: item.sizeId ?? null,
          modifierIds: [],
          note: `loadtest-vu-${vuId}`,
          quantity: 1,
        }),
      })
      addedItem = true
    } else if (cfg.writeRounds && addedItem && !placedRound && vuId % 5 === 0 && Date.now() < stopAt) {
      // 1 representative device per table (~20% of table VUs) submits the shared round.
      await timedFetch(metrics, "POST /api/table/[qr]/round", `${cfg.url}/api/table/${qrToken}/round`, {
        method: "POST",
        headers: { ...baseHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: crypto.randomUUID() }),
      })
      placedRound = true
    }

    const jitter = Math.floor(Math.random() * 400)
    const remaining = stopAt - Date.now()
    if (remaining <= 0) break
    await sleep(Math.min(remaining, cfg.pollMs + jitter))
  }
}

async function runWalkInBrowserDevice(vuId, cfg, metrics, stopAt) {
  const fakeIp = `10.98.${Math.floor(vuId / 250)}.${(vuId % 250) + 1}`
  const baseHeaders = { "x-forwarded-for": fakeIp }

  while (Date.now() < stopAt) {
    await timedFetch(metrics, "SSR /vi", `${cfg.url}/vi`, { headers: baseHeaders })
    if (Date.now() >= stopAt) break
    await timedFetch(metrics, "SSR /vi/menu", `${cfg.url}/vi/menu`, { headers: baseHeaders })
    await timedFetch(metrics, "GET /api/menu", `${cfg.url}/api/menu`, { headers: baseHeaders })
    await timedFetch(metrics, "GET /api/settings", `${cfg.url}/api/settings`, { headers: baseHeaders })
    const img = SAMPLE_IMAGES[vuId % SAMPLE_IMAGES.length]
    await timedFetch(metrics, "STATIC /images/menu/*", `${cfg.url}${img}`, { headers: baseHeaders })

    const remaining = stopAt - Date.now()
    if (remaining <= 0) break
    await sleep(Math.min(remaining, 4000 + Math.floor(Math.random() * 2000)))
  }
}

async function runSpikeArrivalDevice(vuId, cfg, metrics, stopAt) {
  const fakeIp = `10.97.${Math.floor(vuId / 250)}.${(vuId % 250) + 1}`
  const baseHeaders = { "x-forwarded-for": fakeIp }
  const qrToken = cfg.qrTokens.length > 0 ? cfg.qrTokens[vuId % cfg.qrTokens.length] : null

  while (Date.now() < stopAt) {
    if (qrToken) {
      await Promise.all([
        timedFetch(metrics, "GET /api/table/[qr]", `${cfg.url}/api/table/${qrToken}`, { headers: baseHeaders }),
        timedFetch(metrics, "GET /api/table/[qr]/session", `${cfg.url}/api/table/${qrToken}/session`, { headers: baseHeaders }),
        timedFetch(metrics, "GET /api/menu", `${cfg.url}/api/menu`, { headers: baseHeaders }),
      ])
    } else {
      await Promise.all([
        timedFetch(metrics, "GET /api/menu", `${cfg.url}/api/menu`, { headers: baseHeaders }),
        timedFetch(metrics, "GET /api/settings", `${cfg.url}/api/settings`, { headers: baseHeaders }),
      ])
    }

    const remaining = stopAt - Date.now()
    if (remaining <= 0) break
    await sleep(Math.min(remaining, 2500 + Math.floor(Math.random() * 1000)))
  }
}

async function runStaffOpsDevice(vuId, cfg, metrics, stopAt) {
  const fakeIp = `10.96.0.${(vuId % 250) + 1}`
  const headers = {
    "x-forwarded-for": fakeIp,
    ...(cfg.staffCookie ? { cookie: cfg.staffCookie } : {}),
  }

  while (Date.now() < stopAt) {
    if (cfg.staffCookie) {
      await timedFetch(metrics, "GET /api/staff/kds/orders", `${cfg.url}/api/staff/kds/orders`, { headers })
      await timedFetch(metrics, "GET /api/staff/tables", `${cfg.url}/api/staff/tables`, { headers })
    } else {
      await timedFetch(metrics, "SSR /vi/login", `${cfg.url}/vi/login`, { headers })
    }
    const remaining = stopAt - Date.now()
    if (remaining <= 0) break
    await sleep(Math.min(remaining, 3500 + Math.floor(Math.random() * 1000)))
  }
}

async function discoverCatalog(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/api/menu`, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return []
    const data = await res.json()
    return (data.items ?? [])
      .filter((i) => i.isAvailable !== false)
      .slice(0, 12)
      .map((i) => ({ id: i.id, sizeId: i.sizes?.[0]?.id ?? null }))
  } catch {
    return []
  }
}

async function main() {
  const cfg = parseArgs(process.argv)
  assertSafeTarget(cfg.url, cfg.allowStaging)

  const catalogItems = await discoverCatalog(cfg.url)

  const tableCount = cfg.qrTokens.length > 0 ? Math.round(cfg.vus * 0.6) : 0
  const walkInCount = cfg.qrTokens.length > 0 ? Math.round(cfg.vus * 0.25) : Math.round(cfg.vus * 0.75)
  const spikeCount = Math.round(cfg.vus * 0.1)
  const staffCount = Math.max(1, cfg.vus - tableCount - walkInCount - spikeCount)

  console.log(`\n=== PhaDinCafe Load Test (${cfg.vus} Concurrent Devices) ===`)
  console.log(`Target:    ${cfg.url}`)
  console.log(`Duration:  ${cfg.durationSec}s (ramp-up: ${cfg.rampSec}s, guest poll: ${cfg.pollMs}ms)`)
  console.log(
    `Mix:       ${tableCount} dine-in table | ${walkInCount} walk-in menu | ${spikeCount} QR spike | ${staffCount} staff/login`
  )
  console.log(
    `Catalog:   ${catalogItems.length} items discovered | QR tokens: ${cfg.qrTokens.length} | writeCart=${cfg.writeCart} | writeRounds=${cfg.writeRounds}\n`
  )

  const metrics = new MetricsCollector()
  const startedAt = performance.now()
  const stopAt = Date.now() + cfg.durationSec * 1000

  const tasks = []
  let vuIndex = 0
  const totalVus = tableCount + walkInCount + spikeCount + staffCount

  function launch(fn) {
    const myIndex = vuIndex++
    const delayMs = cfg.rampSec > 0 ? Math.floor((myIndex / Math.max(totalVus, 1)) * cfg.rampSec * 1000) : 0
    tasks.push(
      (async () => {
        if (delayMs > 0) await sleep(delayMs)
        if (Date.now() < stopAt) {
          await fn(myIndex)
        }
      })()
    )
  }

  for (let i = 0; i < tableCount; i++) {
    launch((id) => runGuestTableDevice(id, cfg, metrics, stopAt, catalogItems))
  }
  for (let i = 0; i < walkInCount; i++) {
    launch((id) => runWalkInBrowserDevice(id, cfg, metrics, stopAt))
  }
  for (let i = 0; i < spikeCount; i++) {
    launch((id) => runSpikeArrivalDevice(id, cfg, metrics, stopAt))
  }
  for (let i = 0; i < staffCount; i++) {
    launch((id) => runStaffOpsDevice(id, cfg, metrics, stopAt))
  }

  await Promise.all(tasks)

  const elapsedSec = (performance.now() - startedAt) / 1000
  const summary = metrics.summarize(elapsedSec)

  console.log("=== Summary ===")
  console.log(JSON.stringify(summary, null, 2))

  if (summary.errorRatePct > 1.0) {
    console.error(`\n[SLO FAIL] 5xx/network error rate ${summary.errorRatePct}% exceeded 1.0%`)
    process.exitCode = 1
  } else {
    console.log(`\n[SLO PASS] 5xx/network error rate ${summary.errorRatePct}% within threshold.`)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
