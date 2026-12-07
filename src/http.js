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

function clientIp(req, trust) {
  const direct = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (!trust) return direct;
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  // TRUST_PROXY = nombre de relais de confiance devant l'application
  const idx = xff.length - trust;
  // chaîne plus courte que prévu : l'en-tête ne vient pas de nos relais, on garde l'adresse TCP
  return (idx >= 0 ? xff[idx] : direct).replace(/^::ffff:/, "");
}

function readBody(req, limit = 262144) {
  return new Promise((res, rej) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > limit) { rej(new U.HttpError(413, "err.body_too_large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => res(Buffer.concat(chunks)));
    req.on("error", rej);
  });
}

function cookies(req) {
  const o = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return o;
}

function securityHeaders(cfg, pathname) {
  const embeddable = pathname.startsWith("/book") || pathname.startsWith("/static/");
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
      ent = { buf, type: MIME[path.extname(file)] || "application/octet-stream", etag: '"' + U.sha256(buf).slice(0, 16) + '"' };
      staticCache.set(file, ent);
    }
    if (c.req.headers["if-none-match"] === ent.etag) { c.res.writeHead(304, { etag: ent.etag }); return c.res.end(); }
    c.res.writeHead(200, { "content-type": ent.type, "content-length": ent.buf.length, etag: ent.etag, "cache-control": "no-cache", ...extra });
    c.res.end(ent.buf);
  }

  const server = http.createServer(async (req, res) => {
    const t0 = Date.now();
    const url = new URL(req.url, "http://x");
    const c = {
      req, res, url, query: Object.fromEntries(url.searchParams), params: {}, body: null, ip: clientIp(req, cfg.trustProxy), headers: req.headers, cookies: cookies(req),
      setHeaders: {}, user: null, token: null, session: null, lang: I.normalize(req.headers["x-lang"]) || I.normalize(url.searchParams.get("lang")) || I.negotiate(req.headers["accept-language"], app.L ? app.L.defLang() : "fr"),
      json(status, obj) { const b = JSON.stringify(obj); res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...this.setHeaders }); res.end(b); },
      text(status, s, type = "text/plain; charset=utf-8", extra = {}) { res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...this.setHeaders, ...extra }); res.end(s); },
      redirect(loc, status = 302) { res.writeHead(status, { location: loc, ...this.setHeaders }); res.end(); },
      file(f, extra) { serveFile(this, f, { ...this.setHeaders, ...extra }); },
    };
    for (const [k, v] of Object.entries(securityHeaders(cfg, url.pathname))) res.setHeader(k, v);
    let status = 500;
    res.on("finish", () => {
      status = res.statusCode;
      if (cfg.logRequests && url.pathname !== "/healthz") process.stdout.write(JSON.stringify({ type: "http", ts: new Date().toISOString(), method: req.method, path: url.pathname, status, ms: Date.now() - t0, ip: c.ip }) + "\n");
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
          if (!/json/.test(req.headers["content-type"] || "")) throw new U.HttpError(415, "err.json_expected");
          try { c.body = JSON.parse(raw.toString("utf8")); } catch { throw new U.HttpError(400, "err.json_invalid"); }
        } else c.body = {};
      }
      await m.route.handler(c);
    } catch (e) {
      if (res.headersSent) return res.end();
      const st = e.status || 500;
      if (st >= 500) process.stderr.write(JSON.stringify({ type: "error", path: url.pathname, error: String(e && e.stack || e) }) + "\n");
      const msg = st >= 500 ? I.t(c.lang, "err.internal") : e.key ? I.t(c.lang, e.key, e.vars) : e.message;
      if (e.retryAfter) c.setHeaders["retry-after"] = String(e.retryAfter);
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
module.exports = { createRouter, createApp, limiter, cookies, clientIp };
