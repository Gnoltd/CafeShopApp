import http from "k6/http"
import { check, sleep } from "k6"

/**
 * k6 Load Test Scenario for PhaDinCafe (100–150 Concurrent Devices)
 *
 * Run against local or staging ONLY:
 *   k6 run -e BASE_URL=http://127.0.0.1:8787 -e QR_TOKENS="tok1,tok2,tok3" scripts/load-test-150.k6.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "")
const QR_TOKENS = (__ENV.QR_TOKENS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)

if (/app\.phadincafe\.workers\.dev|phadincafe\.vercel\.app/i.test(BASE_URL)) {
  throw new Error(`Refusing to run k6 load test against production BASE_URL=${BASE_URL}`)
}

export const options = {
  scenarios: {
    dine_in_guests: {
      executor: "ramping-vus",
      exec: "dineInGuest",
      startVUs: 10,
      stages: [
        { duration: "2m", target: 60 },
        { duration: "3m", target: 90 },
        { duration: "5m", target: 90 },
        { duration: "1m", target: 105 },
        { duration: "2m", target: 0 },
      ],
    },
    walk_in_browsers: {
      executor: "ramping-vus",
      exec: "walkInBrowser",
      startVUs: 5,
      stages: [
        { duration: "2m", target: 25 },
        { duration: "3m", target: 40 },
        { duration: "5m", target: 40 },
        { duration: "1m", target: 50 },
        { duration: "2m", target: 0 },
      ],
    },
    staff_ops_check: {
      executor: "constant-vus",
      exec: "staffLoginCheck",
      vus: 10,
      duration: "13m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{endpoint:menu}": ["p(95)<250"],
    "http_req_duration{endpoint:session}": ["p(95)<500", "p(99)<1200"],
  },
}

export function dineInGuest() {
  if (QR_TOKENS.length === 0) {
    walkInBrowser()
    return
  }
  const token = QR_TOKENS[__VU % QR_TOKENS.length]
  const headers = { "x-forwarded-for": `10.99.${Math.floor(__VU / 250)}.${(__VU % 250) + 1}` }

  const res = http.get(`${BASE_URL}/api/table/${token}/session`, {
    headers,
    tags: { endpoint: "session" },
  })
  check(res, { "session 200": (r) => r.status === 200 })
  sleep(3)
}

export function walkInBrowser() {
  const headers = { "x-forwarded-for": `10.98.${Math.floor(__VU / 250)}.${(__VU % 250) + 1}` }
  const menuRes = http.get(`${BASE_URL}/api/menu`, {
    headers,
    tags: { endpoint: "menu" },
  })
  check(menuRes, { "menu 200": (r) => r.status === 200 })
  sleep(4)
}

export function staffLoginCheck() {
  const res = http.get(`${BASE_URL}/vi/login`, { tags: { endpoint: "login_page" } })
  check(res, { "login page 200": (r) => r.status === 200 })
  sleep(5)
}
