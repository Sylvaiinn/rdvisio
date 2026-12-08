"use strict";
// Webhooks signés (HMAC-SHA256) avec garde SSRF, file de livraison persistante, relances espacées.
const dns = require("node:dns").promises;
const net = require("node:net");
const https = require("node:https");
const U = require("./util");
const { num } = require("./db");

/** Adresse IP -> 16 octets (IPv4 en forme « mappée »), ou null. */
function ipBytes(ip) {
  ip = String(ip).replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (net.isIPv4(ip)) { const o = ip.split(".").map(Number); return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, ...o]; }
  if (!net.isIPv6(ip)) return null;
  let tail = [];
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (m) { const o = m[2].split(".").map(Number); ip = m[1] + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16); }
  const [h, t] = ip.split("::");
  const head = h ? h.split(":") : [], rest = t === undefined ? [] : t ? t.split(":") : [];
  const groups = t === undefined ? head : [...head, ...Array(8 - head.length - rest.length).fill("0"), ...rest];
  if (groups.length !== 8) return null;
  for (const g of groups) { const n = parseInt(g, 16); tail.push(n >> 8, n & 255); }
  return tail;
}
// plages IPv4 non publiques (RFC 6890 / 5735) : [début, longueur du préfixe]
const V4_BLOCKED = [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]
  .map(([a, n]) => [a.split(".").reduce((x, y) => x * 256 + +y, 0), n]);
function v4Blocked(b) {
  const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  return V4_BLOCKED.some(([base, bits]) => (n >>> (32 - bits)) === (base >>> (32 - bits)));
}
/** Vrai si l'adresse n'est pas une adresse publique routable : privées, boucle locale, lien local, CGNAT, multicast, réservées, et IPv6 qui en embarquent
 *  (mappées ::ffff:a.b.c.d, NAT64 64:ff9b::/96, 6to4 2002::/16, compatibles ::a.b.c.d, Teredo). Une adresse illisible est refusée. */
function privateIp(ip) {
  const b = ipBytes(ip);
  if (!b) return true;
  const z = (from, to) => b.slice(from, to).every((x) => x === 0);
  if (z(0, 10) && b[10] === 255 && b[11] === 255) return v4Blocked(b.slice(12));   // IPv4 (ou mappée)
  if (z(0, 12)) return true;                                                          // :: , ::1 , ::a.b.c.d (compatible, obsolète)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && z(4, 12)) return v4Blocked(b.slice(12)); // NAT64
  if (b[0] === 0x20 && b[1] === 0x02) return true;                                   // 6to4 : routé via un relais, jamais utile ici
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true;      // Teredo
  if ((b[0] & 0xfe) === 0xfc) return true;                                            // fc00::/7 (ULA)
  if (b[0] === 0xfe && (b[1] & 0xc0) >= 0x80) return true;                            // fe80::/10 lien local, fec0::/10 site local
  if (b[0] === 0xff) return true;                                                     // multicast
  if (b[0] === 0x01 && b[1] === 0 && z(2, 8)) return true;                           // 100::/64 (discard)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentation
  return !(b[0] >= 0x20 && b[0] <= 0x3f);                                             // seul 2000::/3 est de l'unicast global
}
/** Contrôle l'URL et résout le nom UNE fois ; l'adresse retenue est attachée à l'URL retournée (u.pin) pour s'y connecter sans nouvelle résolution. */
async function guard(urlStr, allowPrivate) {
  const u = new URL(urlStr);
  if (!["https:", "http:"].includes(u.protocol)) throw new Error("schéma refusé");
  if (allowPrivate) return u;
  if (u.protocol !== "https:") throw new Error("HTTPS requis");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIPv6(host) ? 6 : 4 }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error("adresse privée refusée");
  u.pin = { address: addrs[0].address, family: addrs[0].family || (net.isIPv6(addrs[0].address) ? 6 : 4), host };
  return u;
}
/** fetch d'origine de Node (et non un remplaçant posé par des essais ou une instrumentation) ; en cas de doute on retombe sur fetch, comportement antérieur. */
const nativeFetch = (f) => typeof f === "function" && f.name === "fetch" && /fetchImpl|\[native code\]/.test(Function.prototype.toString.call(f));
/** POST vers l'adresse déjà vérifiée par guard() : connexion à cette IP (aucune seconde résolution DNS), SNI et certificat vérifiés sur le nom d'origine, pas de redirection. */
function pinnedPost(u, headers, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({ protocol: "https:", hostname: u.pin.host, port: u.port || 443, path: u.pathname + u.search, method: "POST", timeout: 10000,
      servername: net.isIP(u.pin.host) ? undefined : u.pin.host, headers: { ...headers, "content-length": Buffer.byteLength(body) },
      lookup: (h, o, cb) => (o && o.all ? cb(null, [{ address: u.pin.address, family: u.pin.family }]) : cb(null, u.pin.address, u.pin.family)) },
    (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); res.on("error", reject); });
    req.on("timeout", () => req.destroy(new Error("délai dépassé")));
    req.on("error", reject); req.end(body);
  });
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
    const u = await guard(url, allowPrivate);
    const ts = Math.floor(Date.now() / 1000);
    // secret vide (canal « message court » sans signature) : pas d'en-tête de signature
    const headers = { "content-type": "application/json", "user-agent": "rdv-webhook/1", "x-rdv-event": event, "x-rdv-timestamp": String(ts), ...(secret ? { "x-rdv-signature": sign(secret, ts, body) } : {}) };
    // destination publique : connexion épinglée sur l'IP vérifiée. Réseau privé autorisé explicitement, ou fetch remplacé (instrumentation, essais) : fetch.
    if (u.pin && nativeFetch(globalThis.fetch)) return pinnedPost(u, headers, body);
    const r = await fetch(url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000), headers, body });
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
module.exports = { make, privateIp, guard, pinnedPost };
