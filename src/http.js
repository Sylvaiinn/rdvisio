"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const U = require("./util");
const I = require("./i18n");

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json" };

function createRouter() {
  const routes = [];
  const add = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "/?$");
    routes.push({ method, re, keys, handler, opts });
  };
  const match = (method, pathname) => {
    let pathMatched = false;
    for (const r of routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      r.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch { params[k] = m[i + 1]; } });
      return { route: r, params };
    }
    return { pathMatched };
  };
  return { add, match, get: (p, h, o) => add("GET", p, h, o), post: (p, h, o) => add("POST", p, h, o), put: (p, h, o) => add("PUT", p, h, o), patch: (p, h, o) => add("PATCH", p, h, o), delete: (p, h, o) => add("DELETE", p, h, o) };
}

/** Chemin sans les secrets qu'il porte (jetons de gestion, de liste d'attente, flux iCal) : jamais écrit tel quel dans les journaux. */
const SECRET_PATHS = [/^(\/api\/public\/bookings\/)[^/]+/, /^(\/booking\/)[^/]+/, /^(\/api\/public\/waitlist\/)[^/]+/, /^(\/waitlist\/)[^/]+/, /^(\/ical\/)[^/]+/];
function logPath(p) { for (const re of SECRET_PATHS) if (re.test(p)) return p.replace(re, "$1***"); return p; }

function clientIp(req, trust) {
  const direct = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (!trust) return direct;
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  // TRUST_PROXY = nombre de relais de confiance devant l'application
  const idx = xff.length - trust;
  // chaîne plus courte que prévu : l'en-tête ne vient pas de nos relais, on garde l'adresse TCP
  const ip = (idx >= 0 ? xff[idx] : direct).replace(/^::ffff:/, "");
  return require("node:net").isIP(ip) ? ip : direct; // une valeur qui n'est pas une adresse IP ne sert jamais de clé de limitation
}

const DRAIN_MAX = 16 * 1024 * 1024; // au-delà, on coupe : on ne lit pas indéfiniment un envoi démesuré
/** Corps limité à `limit` octets. Un corps trop gros est lu (et jeté) jusqu'au bout, puis refusé en 413 : couper la connexion en cours d'envoi donnait ECONNRESET au client. */
function readBody(req, limit = 262144) {
  return new Promise((res, rej) => {
    let n = 0, over = false; const chunks = [];
    req.on("data", (c) => {
      n += c.length;
      if (over) { if (n > DRAIN_MAX) { rej(new U.HttpError(413, "err.body_too_large")); req.destroy(); } return; }
      if (n > limit) { over = true; chunks.length = 0; } else chunks.push(c);
    });
    req.on("end", () => (over ? rej(new U.HttpError(413, "err.body_too_large")) : res(Buffer.concat(chunks))));
    req.on("error", rej);
  });
}

/* ---------- compression (node:zlib) ---------- */
const zlib = require("node:zlib");
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest\+json)|image\/svg\+xml)/;
const MIN_COMPRESS = 1024;
/** Encodage accepté par le client : br, puis gzip ; null sinon (q=0 refuse). */
function pickEncoding(header) {
  const ok = new Set();
  for (const part of String(header || "").split(",")) {
    const [name, ...ps] = part.trim().toLowerCase().split(";");
    const q = ps.map((x) => /^\s*q\s*=\s*([\d.]+)\s*$/.exec(x)).find(Boolean);
    if ((q ? parseFloat(q[1]) : 1) > 0) ok.add(name);
  }
  return ok.has("br") ? "br" : ok.has("gzip") ? "gzip" : null;
}
const compress = (enc, buf, quality) => (enc === "br"
  ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
  : zlib.gzipSync(buf, { level: Math.min(quality, 9) }));
/** If-None-Match : liste d'étiquettes (faibles ou fortes) ou *. */
const etagMatch = (header, etag) => { if (!header) return false; const h = String(header).trim(); return h === "*" || h.split(",").some((x) => x.trim().replace(/^W\//, "") === etag); };

function cookies(req) {
  const o = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return o;
}

function securityHeaders(cfg, pathname) {
  // page de réservation seulement (pas /booking/<jeton>, la page de gestion)
  const embeddable = pathname === "/book" || pathname.startsWith("/book/") || pathname.startsWith("/static/");
  const fa = embeddable && cfg.embedOrigins.length ? cfg.embedOrigins.join(" ") : "'none'";
  const h = {
    "content-security-policy": `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; font-src 'self'; frame-src ${pathname.startsWith("/admin") ? "'self'" : "'none'"}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors ${fa}`,
    "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  };
  if (cfg.https) h["strict-transport-security"] = "max-age=31536000; includeSubDomains";
  if (fa === "'none'") h["x-frame-options"] = "DENY";
  return h;
}

function createApp(app, router) {
  const { cfg } = app;
  const publicDir = path.join(__dirname, "..", "public");
  const staticCache = new Map();

  function serveFile(c, file, extra = {}) {
    let ent = staticCache.get(file);
    if (!ent) {
      let buf = fs.readFileSync(file);
      // Les pages HTML référencent les scripts et styles avec une empreinte : un relais (CDN, navigateur) qui garde
      // l'ancien fichier en cache ne peut plus servir une version périmée après une mise à jour.
      if (path.extname(file) === ".html") {
        buf = Buffer.from(buf.toString("utf8").replace(/(["'])\/static\/([\w.-]+\.(?:js|css))\1/g, (m, q, name) => {
          try { return `${q}/static/${name}?v=${U.sha256(fs.readFileSync(path.join(publicDir, name))).slice(0, 10)}${q}`; } catch { return m; }
        }));
      }
      const type = MIME[path.extname(file)] || "application/octet-stream";
      ent = { buf, type, etag: '"' + U.sha256(buf).slice(0, 16) + '"', ver: U.sha256(buf).slice(0, 10), packed: {}, compressible: COMPRESSIBLE.test(type) && buf.length >= MIN_COMPRESS };
      staticCache.set(file, ent);
    }
    // ressource versionnée (?v=<empreinte du contenu>, posée par les pages HTML) : cache long ; sinon revalidation par ETag
    const versioned = path.extname(file) !== ".html" && c.query.v === ent.ver;
    const enc = ent.compressible ? pickEncoding(c.req.headers["accept-encoding"]) : null;
    let body = ent.buf, etag = ent.etag;
    if (enc) { body = ent.packed[enc] || (ent.packed[enc] = compress(enc, ent.buf, 9)); etag = ent.etag.slice(0, -1) + "-" + enc + '"'; }
    const h = { etag, "cache-control": versioned ? "public, max-age=31536000, immutable" : "no-cache", ...(ent.compressible ? { vary: "Accept-Encoding" } : {}) };
    if (etagMatch(c.req.headers["if-none-match"], etag)) { c.res.writeHead(304, h); return c.res.end(); }
    c.res.writeHead(200, { "content-type": ent.type, "content-length": body.length, ...h, ...(enc ? { "content-encoding": enc } : {}), ...extra });
    c.res.end(body);
  }

  const server = http.createServer(async (req, res) => {
    const t0 = Date.now();
    const url = new URL(req.url, "http://x");
    const c = {
      req, res, url, query: Object.fromEntries(url.searchParams), params: {}, body: null, ip: clientIp(req, cfg.trustProxy), headers: req.headers, cookies: cookies(req),
      setHeaders: {}, user: null, token: null, session: null, lang: I.normalize(req.headers["x-lang"]) || I.normalize(url.searchParams.get("lang")) || I.negotiate(req.headers["accept-language"], app.L ? app.L.defLang() : "fr"),
      json(status, obj, extra = {}) {
        let b = Buffer.from(JSON.stringify(obj));
        const h = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...this.setHeaders, ...extra };
        // compression des réponses GET volumineuses (pas /api/admin/me : il porte le jeton CSRF)
        if (req.method === "GET" && url.pathname !== "/api/admin/me") {
          h.vary = [h.vary, "Accept-Encoding"].filter(Boolean).join(", ");
          const enc = b.length >= MIN_COMPRESS ? pickEncoding(req.headers["accept-encoding"]) : null;
          if (enc) { b = compress(enc, b, 4); h["content-encoding"] = enc; }
        }
        h["content-length"] = b.length;
        res.writeHead(status, h); res.end(b);
      },
      /** JSON avec ETag et revalidation (« no-cache ») : 304 si le client a déjà ce contenu. */
      jsonEtag(status, obj) {
        const raw = JSON.stringify(obj), etag = '"' + U.sha256(raw).slice(0, 16) + '"';
        const h = { etag, "cache-control": "no-cache", vary: "Accept-Encoding" };
        if (etagMatch(req.headers["if-none-match"], etag) || etagMatch(req.headers["if-none-match"], etag.slice(0, -1) + "-br\"") || etagMatch(req.headers["if-none-match"], etag.slice(0, -1) + "-gzip\"")) { res.writeHead(304, h); return res.end(); }
        const enc = Buffer.byteLength(raw) >= MIN_COMPRESS ? pickEncoding(req.headers["accept-encoding"]) : null;
        let b = Buffer.from(raw);
        if (enc) { b = compress(enc, b, 4); h["content-encoding"] = enc; h.etag = etag.slice(0, -1) + "-" + enc + '"'; }
        res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": b.length, ...this.setHeaders, ...h }); res.end(b);
      },
      text(status, s, type = "text/plain; charset=utf-8", extra = {}) { res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...this.setHeaders, ...extra }); res.end(s); },
      redirect(loc, status = 302) { res.writeHead(status, { location: loc, ...this.setHeaders }); res.end(); },
      file(f, extra) { serveFile(this, f, { ...this.setHeaders, ...extra }); },
    };
    for (const [k, v] of Object.entries(securityHeaders(cfg, url.pathname))) res.setHeader(k, v);
    let status = 500;
    res.on("finish", () => {
      status = res.statusCode;
      if (cfg.logRequests && url.pathname !== "/healthz") process.stdout.write(JSON.stringify({ type: "http", ts: new Date().toISOString(), method: req.method, path: logPath(url.pathname), status, ms: Date.now() - t0, ip: c.ip }) + "\n");
    });
    try {
      if (req.method === "GET" && url.pathname.startsWith("/static/")) {
        const rel = path.normalize(url.pathname.slice(8));
        if (rel.startsWith("..") || path.isAbsolute(rel)) throw new U.HttpError(404, "err.not_found");
        const f = path.join(publicDir, rel);
        if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new U.HttpError(404, "err.not_found");
        return c.file(f);
      }
      const m = router.match(req.method === "HEAD" ? "GET" : req.method, url.pathname);
      if (!m.route) throw new U.HttpError(m.pathMatched ? 405 : 404, m.pathMatched ? "err.method_not_allowed" : "err.not_found");
      c.params = m.params;
      if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
        const raw = await readBody(req, m.route.opts.bodyLimit);
        c.raw = raw;
        if (raw.length) {
          if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] || "")) throw new U.HttpError(415, "err.json_expected");
          try { c.body = JSON.parse(raw.toString("utf8")); } catch { throw new U.HttpError(400, "err.json_invalid"); }
        } else c.body = {};
      }
      await m.route.handler(c);
    } catch (e) {
      if (res.headersSent) return res.end();
      const st = e.status || 500;
      if (st >= 500) process.stderr.write(JSON.stringify({ type: "error", path: logPath(url.pathname), error: String(e && e.stack || e) }) + "\n");
      const msg = st >= 500 ? I.t(c.lang, "err.internal") : e.key ? I.t(c.lang, e.key, e.vars) : e.message;
      if (e.retryAfter) c.setHeaders["retry-after"] = String(e.retryAfter);
      if (st === 413) c.setHeaders.connection = "close";
      if (/^\/(api|mcp|ical)/.test(url.pathname)) c.json(st, { error: msg, ...(e.extra || {}) });
      else c.text(st, `<!doctype html><html lang="${c.lang}"><meta charset=utf-8><title>${st}</title><link rel=stylesheet href=/static/app.css><main class=card><h1>${st}</h1><p>${U.esc(msg)}</p><p><a href=/>←</a></p></main>`, "text/html; charset=utf-8");
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000; server.keepAliveTimeout = 5000;
  return server;
}

/* limiteur à fenêtre glissante, en mémoire */
function limiter() {
  const m = new Map();
  return {
    hit(key, max, windowMs) {
      const now = Date.now(); const arr = (m.get(key) || []).filter((t) => now - t < windowMs);
      if (arr.length >= max) { m.set(key, arr); return false; }
      arr.push(now); m.set(key, arr); return true;
    },
    count(key, windowMs) { const now = Date.now(); return (m.get(key) || []).filter((t) => now - t < windowMs).length; },
    clear(key) { m.delete(key); },
    gc() { const now = Date.now(); for (const [k, v] of m) if (!v.some((t) => now - t < 3600000)) m.delete(k); },
  };
}
module.exports = { createRouter, createApp, limiter, cookies, clientIp, logPath };
