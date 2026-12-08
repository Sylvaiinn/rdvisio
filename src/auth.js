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
  const pubUser = (u) => u && ({ id: u.id, email: u.email, name: u.name, role: u.role, totp_enabled: !!u.totp_enabled, active: !!u.active, sso: !!u.oidc_sub, invited: !u.pw_hash && !u.oidc_sub, last_login: u.last_login, created_at: u.created_at });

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
  /** Vérifie e-mail + mot de passe (+ TOTP) sans ouvrir de session ; sert à la connexion et au rattachement SSO. */
  function checkLocal(c, { email, password, totp }) {
    email = U.clean(email, 254).toLowerCase();
    throttle(c.ip, email);
    const u = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    const ok = u && u.active && u.pw_hash && U.verifyPassword(String(password || ""), u.pw_hash);
    if (!ok) { if (!u) crypto.scryptSync("x", "y", 64); failed(c.ip, email); audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "credentials" }); throw new U.HttpError(401, "Identifiants incorrects."); }
    if (u.totp_enabled) {
      if (!totp) throw Object.assign(new U.HttpError(401, "Code à deux facteurs requis."), { extra: { totp_required: true } });
      const secret = U.tryDecrypt(cfg.secret, u.totp_secret);
      if (secret === null) { audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "totp_unreadable" }); throw new U.HttpError(401, "Le secret de la double authentification de ce compte est illisible (secret applicatif différent de celui d'origine). Demandez à un administrateur de la désactiver (commande reset-totp), puis réactivez-la."); }
      if (!U.totpVerify(secret, totp) && !useRecovery(u, totp)) { failed(c.ip, email); audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "totp" }); throw new U.HttpError(401, "Code à deux facteurs incorrect."); }
    }
    attempts.clear("login:u:" + email);
    return u;
  }
  function login(c, body) {
    if (!cfg.localAuth) throw new U.HttpError(403, "Connexion locale désactivée.");
    const u = checkLocal(c, body);
    const csrf = createSession(c, u);
    audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "auth.login", { type: "user", id: u.id }, { method: "local" });
    return { user: pubUser(u), csrf };
  }

  return { newRecoveryCodes, resolve, need, can, actor, login, checkLocal, createSession, destroySession, pubUser, allowedServices, cookieName, SCOPES, userById, sameOrigin };
}
module.exports = { make, SCOPES, ROLE_PERMS };
