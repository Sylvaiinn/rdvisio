"use strict";
// Webhooks signés (HMAC-SHA256) avec garde SSRF, file de livraison persistante, relances espacées.
const dns = require("node:dns").promises;
const net = require("node:net");
const U = require("./util");
const { num } = require("./db");

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || x.startsWith("::ffff:127.") || x.startsWith("::ffff:10.") || x.startsWith("::ffff:192.168.");
}
async function guard(urlStr, allowPrivate) {
  const u = new URL(urlStr);
  if (!["https:", "http:"].includes(u.protocol)) throw new Error("schéma refusé");
  if (allowPrivate) return u;
  if (u.protocol !== "https:") throw new Error("HTTPS requis");
  const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error("adresse privée refusée");
  return u;
}

function make(app) {
  const { db, cfg } = app;
  function emit(event, data) {
    if (!cfg.webhooks) return;
    const payload = JSON.stringify({ event, created: Date.now(), data });
    for (const w of db.prepare("SELECT * FROM webhooks WHERE active=1").all()) {
      if (w.events !== "*" && !w.events.split(",").includes(event)) continue;
      db.prepare("INSERT INTO webhook_deliveries(webhook_id,event,payload,next_at,created_at) VALUES(?,?,?,?,?)").run(w.id, event, payload, Date.now(), Date.now());
    }
  }
  const sign = (secret, ts, body) => "sha256=" + U.hmac(secret, `${ts}.${body}`);
  async function post(url, secret, body, event, allowPrivate) {
    await guard(url, allowPrivate);
    const ts = Math.floor(Date.now() / 1000);
    // secret vide (canal « message court » sans signature) : pas d'en-tête de signature
    const r = await fetch(url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/json", "user-agent": "rdv-webhook/1", "x-rdv-event": event, "x-rdv-timestamp": String(ts), ...(secret ? { "x-rdv-signature": sign(secret, ts, body) } : {}) }, body });
    return r.status;
  }
  /** Reprises : 5 essais au plus, espacés de n² × 30 s (partagé avec le canal « message court »). */
  const MAX_ATTEMPTS = 5, retryAt = (attempts) => Date.now() + attempts * attempts * 30000;
  async function deliver() {
    if (!cfg.webhooks) return 0;
    const rows = db.prepare("SELECT d.*, w.url, w.secret FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id WHERE d.status='pending' AND d.next_at <= ? ORDER BY d.id LIMIT 20").all(Date.now());
    for (const d of rows) {
      let code = null, err = null;
      try { code = await post(d.url, d.secret, d.payload, d.event, cfg.allowPrivateWebhooks); } catch (e) { err = String(e.message).slice(0, 200); }
      const ok = code && code >= 200 && code < 300;
      const attempts = d.attempts + 1;
      db.prepare("UPDATE webhook_deliveries SET attempts=?, http_code=?, error=?, status=?, next_at=? WHERE id=?")
        .run(attempts, code, err || (ok ? null : `HTTP ${code}`), ok ? "ok" : attempts >= MAX_ATTEMPTS ? "failed" : "pending", retryAt(attempts), d.id);
      db.prepare("UPDATE webhooks SET failures = CASE WHEN ? THEN 0 ELSE failures+1 END WHERE id=?").run(ok ? 1 : 0, d.id);
    }
    return rows.length;
  }
  async function siem(ev) {
    if (!cfg.siem) return;
    const body = JSON.stringify(ev);
    try { await post(cfg.siem.url, cfg.siem.secret || "x", body, "audit", true); } catch (e) { process.stderr.write(JSON.stringify({ type: "siem_error", error: String(e.message) }) + "\n"); }
  }
  function purge() { db.prepare("DELETE FROM webhook_deliveries WHERE created_at < ?").run(Date.now() - 14 * 864e5); }
  return { emit, deliver, siem, purge, guard, sign, post, MAX_ATTEMPTS, retryAt, pending: () => num(db.prepare("SELECT COUNT(*) c FROM webhook_deliveries WHERE status='pending'").get().c) };
}
module.exports = { make, privateIp, guard };
