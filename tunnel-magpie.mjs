// Keep an OpenTunnel route pointing at a local Magpie gateway so other
// machines can reach it.
//
//   bun add @opentunnel/client
//   bun tunnel-magpie.mjs
//
// Environment (all optional):
//   MAGPIE_TUNNEL_ROUTE     route name, default "magpie"  -> https://<route>.<tunnel-hostname>
//   MAGPIE_TUNNEL_PORT      local Magpie port, default 3425
//   MAGPIE_TUNNEL_PROFILE   OpenTunnel profile, default "default"
//   MAGPIE_TUNNEL_PROXY     proxy URL for the OpenTunnel API/bridge (else HTTPS_PROXY)
//   MAGPIE_TUNNEL_IP        pin the target IPv4 instead of auto-detecting the LAN one
//   MAGPIE_TUNNEL_LOG       log file, default ./tunnel.log
//   MAGPIE_TUNNEL_STATUS    status file, default ./status.json
//
// Why the target is the LAN address and not 127.0.0.1: Magpie treats requests
// from loopback as local and accepts any token. A route pointed at loopback
// would therefore let anyone holding the tunnel URL use the gateway without a
// key. Pointing the route at the machine's own LAN address makes the peer
// non-loopback, so Magpie asks for an enabled gateway key like any remote call
// (with "Share on local network" on).
import { create } from "@opentunnel/client"
import os from "node:os"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROUTE = process.env.MAGPIE_TUNNEL_ROUTE || "magpie"
const PORT = Number(process.env.MAGPIE_TUNNEL_PORT || 3425)
const PROFILE = process.env.MAGPIE_TUNNEL_PROFILE || "default"
const LOG = process.env.MAGPIE_TUNNEL_LOG || path.join(HERE, "tunnel.log")
const STATUS = process.env.MAGPIE_TUNNEL_STATUS || path.join(HERE, "status.json")
const PINNED_IP = process.env.MAGPIE_TUNNEL_IP || ""

if (process.env.MAGPIE_TUNNEL_PROXY) {
  process.env.HTTPS_PROXY ||= process.env.MAGPIE_TUNNEL_PROXY
  process.env.HTTP_PROXY ||= process.env.MAGPIE_TUNNEL_PROXY
}

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`
  try { fs.appendFileSync(LOG, line + "\n") } catch {}
}
function setStatus(o) {
  try { fs.writeFileSync(STATUS, JSON.stringify(o, null, 2)) } catch {}
}
function lanIP() {
  if (PINNED_IP) return PINNED_IP
  const cands = []
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue
      if (a.address.startsWith("169.254.")) continue // link-local
      cands.push(a.address)
    }
  }
  // Prefer RFC 1918 addresses; virtual adapters with public-looking ranges
  // (VPNs) come second.
  const priv = cands.find((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
  return priv || cands[0] || ""
}

const client = create()

async function runOnce() {
  const ip = lanIP()
  if (!ip) throw new Error("no LAN IPv4 address found")
  let target = `${ip}:${PORT}`
  log(`connecting route ${ROUTE} -> ${target} (profile ${PROFILE})`)
  const conn = await client.tunnel.connect({
    profile: PROFILE,
    routes: { [ROUTE]: target },
    onRouteConflict: "retry",
    onEvent: (e) => log("event " + JSON.stringify(e)),
  })
  const url = conn.urls[ROUTE]
  log(`connected ${url} -> ${target}`)
  setStatus({ url, target, route: ROUTE, tunnel: conn.tunnel?.hostname, updatedAt: new Date().toISOString() })

  // If the LAN address changes (DHCP), retarget the route without re-attaching.
  const timer = setInterval(async () => {
    try {
      const next = `${lanIP()}:${PORT}`
      if (next !== target) {
        await conn.setRoutes({ [ROUTE]: next })
        target = next
        log(`retargeted ${ROUTE} -> ${target}`)
        setStatus({ url, target, route: ROUTE, tunnel: conn.tunnel?.hostname, updatedAt: new Date().toISOString() })
      }
    } catch (e) {
      log("retarget error " + (e?.message || e))
    }
  }, 60000)

  await conn.closed
  clearInterval(timer)
  log("connection closed")
}

for (;;) {
  try { await runOnce() } catch (e) { log("error " + (e?.stack || e)) }
  await new Promise((r) => setTimeout(r, 5000))
}
