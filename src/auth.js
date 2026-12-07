"use strict";
const crypto = require("node:crypto");
const U = require("./util");
const { num } = require("./db");

const ROLE_PERMS = {
  owner: new Set(["*"]),
  admin: new Set(["*"]),
  staff: new Set(["bookings:read", "bookings:write", "config:read"]),
};
const SCOPE_PERMS = {
  read: ["bookings:read", "config:read"],
  write: ["bookings:write"],
  admin: ["config:write", "audit:read"],
};
const SESSION_ONLY = new Set(["users:manage", "tokens:manage"]);
const SCOPES = Object.keys(SCOPE_PERMS);

function make(app) {
  const { db, cfg, audit } = app;
  const cookieName = cfg.https ? "__Host-rdv_sid" : "rdv_sid";
  const attempts = app.limiter;

  const userById = db.prepare("SELECT * FROM users WHERE id=?");
  const pubUser = (u) => u && ({ id: u.id, email: u.email, name: u.name, role: u.role, totp_enabled: !!u.totp_enabled, active: !!u.active, sso: !!u.oidc_sub, last_login: u.last_login, created_at: u.created_at });

  function setCookie(c, value, maxAgeSec) {
    const parts = [`${cookieName}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSec}`];
    if (cfg.https) parts.push("Secure");
    c.setHeaders["set-cookie"] = parts.join("; ");
  }
  function createSession(c, user) {
    const id = U.rand(32), csrf = U.rand(24);
    const now = Date.now();
    db.prepare("INSERT INTO sessions(id_hash,user_id,csrf,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?,?)").run(U.sha256(id), user.id, csrf, now, now + cfg.sessionHours * 3600000, c.ip, String(c.headers["user-agent"] || "").slice(0, 200));
    setCookie(c, id, cfg.sessionHours * 3600);
    db.prepare("UPDATE users SET last_login=? WHERE id=?").run(now, user.id);
    return csrf;
  }
  function destroySession(c) {
    const id = c.cookies[cookieName];
    if (id) db.prepare("DELETE FROM sessions WHERE id_hash=?").run(U.sha256(id));
    setCookie(c, "", 0);
  }

  /** Renseigne c.user / c.token / c.session ; ne lève rien si anonyme. */
  function resolve(c) {
    const h = c.headers.authorization || "";
    if (/^Bearer /i.test(h)) {
      const tok = h.slice(7).trim();
      const row = db.prepare("SELECT * FROM api_tokens WHERE hash=? AND revoked=0").get(U.sha256(tok));
      if (row && (!row.expires_at || row.expires_at > Date.now())) {
        if (!row.last_used || Date.now() - row.last_used > 60000) db.prepare("UPDATE api_tokens SET last_used=? WHERE id=?").run(Date.now(), row.id);
        c.token = { id: row.id, name: row.name, scopes: row.scopes.split(","), serviceIds: row.service_ids ? JSON.parse(row.service_ids) : null };
      } else throw new U.HttpError(401, "Jeton invalide ou expiré.");
      return;
    }
    const sid = c.cookies[cookieName];
    if (!sid) return;
    const s = db.prepare("SELECT * FROM sessions WHERE id_hash=? AND expires_at > ?").get(U.sha256(sid), Date.now());
    if (!s) return;
    const u = userById.get(s.user_id);
    if (!u || !u.active) return;
    c.user = u; c.session = s;
  }

  function actor(c) {
    if (c.token) return { actorType: "token", actorId: c.token.id, label: c.token.name, ip: c.ip, viaToken: true };
    if (c.user) return { actorType: "user", actorId: c.user.id, label: c.user.email, ip: c.ip };
    return { actorType: "public", ip: c.ip };
  }

  function sameOrigin(c) {
    const o = c.headers.origin;
    if (!o) return true;
    const pub = new URL(cfg.publicUrl).origin;
    if (o === pub) return true;
    return !cfg.https && o === `http://${c.headers.host}`;
  }

  function can(c, perm) {
    if (c.token) {
      if (SESSION_ONLY.has(perm)) return false;
      return c.token.scopes.some((s) => (SCOPE_PERMS[s] || []).includes(perm) || (s === "admin" && (perm === "bookings:read" || perm === "bookings:write" || perm === "config:read")));
    }
    if (c.user) { const p = ROLE_PERMS[c.user.role]; return !!p && (p.has("*") || p.has(perm)); }
    return false;
  }
  /** garde : exige une authentification et une permission (CSRF pour les sessions). */
  function need(c, perm) {
    resolve(c);
    if (!c.user && !c.token) throw new U.HttpError(401, "Authentification requise.");
    if (c.user && ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
      if (!sameOrigin(c)) throw new U.HttpError(403, "Origine refusée.");
      if (!U.safeEqual(c.headers["x-csrf-token"] || "", c.session.csrf)) throw new U.HttpError(403, "Jeton CSRF invalide.");
    }
    if (perm && !can(c, perm)) throw new U.HttpError(403, SESSION_ONLY.has(perm) && c.token ? "Réservé à la session web." : "Permission insuffisante.");
    return actor(c);
  }
  function allowedServices(c) { return c.token && c.token.serviceIds ? c.token.serviceIds : null; }

  /* --- throttling connexion --- */
  function throttle(ip, email) {
    const k1 = "login:ip:" + ip, k2 = "login:u:" + String(email).toLowerCase();
    if (attempts.count(k1, 900000) >= 20 || attempts.count(k2, 900000) >= 6) {
      throw Object.assign(new U.HttpError(429, "Trop de tentatives. Réessayez dans quelques minutes."), { retryAfter: 300 });
    }
  }
  const failed = (ip, email) => { attempts.hit("login:ip:" + ip, 1e9, 900000); attempts.hit("login:u:" + String(email).toLowerCase(), 1e9, 900000); };

  /** codes de secours : 8 codes à usage unique, stockés hachés */
  function newRecoveryCodes(userId) {
    const codes = Array.from({ length: 8 }, () => { const r = crypto.randomBytes(5).toString("hex"); return r.slice(0, 5) + "-" + r.slice(5); });
    db.prepare("UPDATE users SET recovery=? WHERE id=?").run(JSON.stringify(codes.map((x) => U.sha256("rc:" + x))), userId);
    return codes;
  }
  function useRecovery(u, input) {
    const code = String(input || "").trim().toLowerCase();
    if (!/^[0-9a-f]{5}-[0-9a-f]{5}$/.test(code) || !u.recovery) return false;
    const list = JSON.parse(u.recovery), h = U.sha256("rc:" + code), i = list.indexOf(h);
    if (i < 0) return false;
    list.splice(i, 1);
    db.prepare("UPDATE users SET recovery=? WHERE id=?").run(JSON.stringify(list), u.id);
    audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: "" }, "auth.recovery_code_used", { type: "user", id: u.id }, { remaining: list.length });
    return true;
  }
  function login(c, { email, password, totp }) {
    email = U.clean(email, 254).toLowerCase();
    throttle(c.ip, email);
    if (!cfg.localAuth) throw new U.HttpError(403, "Connexion locale désactivée.");
    const u = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    const ok = u && u.active && u.pw_hash && U.verifyPassword(String(password || ""), u.pw_hash);
    if (!ok) { if (!u) crypto.scryptSync("x", "y", 64); failed(c.ip, email); audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "credentials" }); throw new U.HttpError(401, "Identifiants incorrects."); }
    if (u.totp_enabled) {
      if (!totp) throw Object.assign(new U.HttpError(401, "Code à deux facteurs requis."), { extra: { totp_required: true } });
      const secret = U.decrypt(cfg.secret, u.totp_secret);
      if (!U.totpVerify(secret, totp) && !useRecovery(u, totp)) { failed(c.ip, email); audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "totp" }); throw new U.HttpError(401, "Code à deux facteurs incorrect."); }
    }
    attempts.clear("login:u:" + email);
    const csrf = createSession(c, u);
    audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "auth.login", { type: "user", id: u.id }, { method: "local" });
    return { user: pubUser(u), csrf };
  }

  /* --- OIDC (code + PKCE, sans dépendance) --- */
  let disco = null;
  async function discovery() {
    if (disco && disco.exp > Date.now()) return disco.doc;
    const r = await fetch(cfg.oidc.issuer + "/.well-known/openid-configuration", { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("discovery " + r.status);
    const doc = await r.json();
    if (doc.issuer.replace(/\/+$/, "") !== cfg.oidc.issuer) throw new Error("issuer inattendu");
    disco = { doc, exp: Date.now() + 3600000 };
    return doc;
  }
  const signState = (o) => { const p = U.b64u(JSON.stringify(o)); return p + "." + U.hmac(cfg.secret, "oidc:" + p); };
  function readState(v) {
    const [p, sig] = String(v || "").split(".");
    if (!p || !sig || !U.safeEqual(sig, U.hmac(cfg.secret, "oidc:" + p))) return null;
    const o = JSON.parse(Buffer.from(p, "base64url").toString());
    return o.exp > Date.now() ? o : null;
  }
  async function oidcStart(c) {
    if (!cfg.oidc) throw new U.HttpError(404, "SSO non configuré.");
    const d = await discovery();
    const verifier = U.rand(48), state = U.rand(16), nonce = U.rand(16);
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const u = new URL(d.authorization_endpoint);
    u.search = new URLSearchParams({ response_type: "code", client_id: cfg.oidc.clientId, redirect_uri: cfg.publicUrl + "/auth/callback", scope: cfg.oidc.scopes, state, nonce, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    c.setHeaders["set-cookie"] = `rdv_oidc=${signState({ state, nonce, verifier, exp: Date.now() + 600000 })}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${cfg.https ? "; Secure" : ""}`;
    c.redirect(u.toString());
  }
  async function oidcCallback(c) {
    if (!cfg.oidc) throw new U.HttpError(404, "SSO non configuré.");
    const st = readState(c.cookies.rdv_oidc);
    const fail = (why) => { audit.log({ actorType: "public", ip: c.ip }, "auth.login_failed", {}, { reason: "oidc_" + why }); c.setHeaders["set-cookie"] = "rdv_oidc=; Path=/auth; Max-Age=0"; return c.redirect("/admin?auth_error=" + why); };
    if (!st || !c.query.code || !U.safeEqual(c.query.state || "", st.state)) return fail("state");
    try {
      const d = await discovery();
      const tr = await fetch(d.token_endpoint, { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: c.query.code, redirect_uri: cfg.publicUrl + "/auth/callback", client_id: cfg.oidc.clientId, client_secret: cfg.oidc.clientSecret, code_verifier: st.verifier }) });
      if (!tr.ok) return fail("token");
      const tok = await tr.json();
      // L'id_token vient directement du point de terminaison par TLS (OIDC Core §3.1.3.7) : on contrôle iss/aud/nonce/exp sans valider la signature.
      const claims = JSON.parse(Buffer.from(String(tok.id_token).split(".")[1], "base64url").toString());
      const aud = [].concat(claims.aud);
      if (claims.iss.replace(/\/+$/, "") !== cfg.oidc.issuer || !aud.includes(cfg.oidc.clientId) || claims.nonce !== st.nonce || claims.exp * 1000 < Date.now()) return fail("claims");
      let info = claims;
      if (d.userinfo_endpoint && tok.access_token) {
        const ur = await fetch(d.userinfo_endpoint, { headers: { authorization: "Bearer " + tok.access_token }, signal: AbortSignal.timeout(8000) });
        if (ur.ok) { const ui = await ur.json(); if (ui.sub === claims.sub) info = { ...claims, ...ui }; }
      }
      const groups = [].concat(info[cfg.oidc.groupsClaim] || []);
      let role = cfg.oidc.defaultRole;
      if (cfg.oidc.adminGroup && groups.includes(cfg.oidc.adminGroup)) role = "admin";
      else if (cfg.oidc.staffGroup && groups.includes(cfg.oidc.staffGroup)) role = "staff";
      if (!["admin", "staff"].includes(role)) return fail("forbidden");
      if (info.email_verified === false) return fail("email");
      // rattachement par `sub` uniquement, jamais par e-mail
      let u = db.prepare("SELECT * FROM users WHERE oidc_sub=?").get(String(claims.sub));
      if (!u) {
        const email = U.clean(info.email || `${claims.sub}@sso.invalid`, 254).toLowerCase();
        if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email)) return fail("exists");
        const r = db.prepare("INSERT INTO users(email,name,role,oidc_sub,created_at) VALUES(?,?,?,?,?)").run(email, U.clean(info.name || email, 120), role, String(claims.sub), Date.now());
        u = userById.get(num(r.lastInsertRowid));
        audit.log({ actorType: "system" }, "user.created", { type: "user", id: u.id }, { via: "oidc", role });
      } else {
        if (!u.active) return fail("disabled");
        if (u.role !== "owner" && u.role !== role) db.prepare("UPDATE users SET role=? WHERE id=?").run(role, u.id);
        u = userById.get(u.id);
      }
      createSession(c, u);
      audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "auth.login", { type: "user", id: u.id }, { method: "oidc" });
      c.setHeaders["set-cookie"] = [c.setHeaders["set-cookie"], "rdv_oidc=; Path=/auth; Max-Age=0"];
      c.redirect("/admin");
    } catch (e) { process.stderr.write(JSON.stringify({ type: "oidc_error", error: String(e.message) }) + "\n"); return fail("error"); }
  }

  return { newRecoveryCodes, resolve, need, can, actor, login, createSession, destroySession, pubUser, allowedServices, oidcStart, oidcCallback, cookieName, SCOPES, userById, sameOrigin };
}
module.exports = { make, SCOPES, ROLE_PERMS };
