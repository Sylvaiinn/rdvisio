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
  function need(c, perm, opts = {}) {
    resolve(c);
    if (!c.user && !c.token) throw new U.HttpError(401, "Authentification requise.");
    if (c.user && ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
      if (!sameOrigin(c)) throw new U.HttpError(403, "Origine refusée.");
      if (!U.safeEqual(c.headers["x-csrf-token"] || "", c.session.csrf)) throw new U.HttpError(403, "Jeton CSRF invalide.");
    }
    if (perm && !can(c, perm)) throw new U.HttpError(403, SESSION_ONLY.has(perm) && c.token ? "Réservé à la session web." : "Permission insuffisante.");
    // jeton limité à des services : la configuration globale lui est fermée, sauf les routes qui filtrent elles-mêmes par service (opts.scoped)
    if (c.token && c.token.serviceIds && perm && perm.startsWith("config:") && !opts.scoped) throw new U.HttpError(403, "Jeton limité à des services : accès refusé.");
    return actor(c);
  }
  /** Rôles autorisés à agir sur l'agenda entier (export des clients, indisponibilités globales) : propriétaire et administrateur ; jamais un jeton limité par service. */
  function wide(c) { return c.token ? !c.token.serviceIds : !!c.user && (c.user.role === "owner" || c.user.role === "admin"); }
  function allowedServices(c) { return c.token && c.token.serviceIds ? c.token.serviceIds : null; }

  /* --- throttling connexion ---
   * Par adresse IP (20 échecs / 15 min) ET par couple (IP, compte) avec un délai qui double à chaque échec au-delà de 3.
   * Plus de verrou global du compte : un tiers ne peut plus empêcher le titulaire de se connecter depuis son adresse habituelle. */
  const pair = new Map(); // "ip|email" -> { n, last }
  const FREE = 3, BASE_S = 5, MAX_S = 900, TTL = 3600000;
  const pairKey = (ip, email) => ip + "|" + String(email).toLowerCase();
  const delayMs = (n) => (n <= FREE ? 0 : Math.min(MAX_S, BASE_S * 2 ** (n - FREE - 1)) * 1000);
  function throttle(ip, email) {
    const now = Date.now(), e = pair.get(pairKey(ip, email));
    let wait = 0;
    if (e && now - e.last < TTL) wait = Math.max(0, e.last + delayMs(e.n) - now);
    if (attempts.count("login:ip:" + ip, 900000) >= 20) wait = Math.max(wait, 300000);
    if (wait > 0) throw Object.assign(new U.HttpError(429, "Trop de tentatives. Réessayez dans quelques minutes."), { retryAfter: Math.max(1, Math.ceil(wait / 1000)) });
  }
  function failed(ip, email) {
    attempts.hit("login:ip:" + ip, 1e9, 900000);
    const k = pairKey(ip, email), now = Date.now(), e = pair.get(k);
    pair.set(k, { n: e && now - e.last < TTL ? e.n + 1 : 1, last: now });
    if (pair.size > 5000) for (const [kk, v] of pair) if (now - v.last > TTL) pair.delete(kk);
    if (pair.size > 10000) pair.delete(pair.keys().next().value);
  }

  /** codes de secours : 8 codes à usage unique de 80 bits (xxxxx-xxxxx-xxxxx-xxxxx), stockés « h2:HMAC(secret, utilisateur + code) » ; l'ancien format (40 bits, SHA-256) reste accepté tant qu'il n'est pas régénéré. */
  const rcHash = (userId, code) => "h2:" + U.hmac(cfg.secret, `rc2:${userId}:${code}`);
  function newRecoveryCodes(userId) {
    const codes = Array.from({ length: 8 }, () => { const r = crypto.randomBytes(10).toString("hex"); return [r.slice(0, 5), r.slice(5, 10), r.slice(10, 15), r.slice(15)].join("-"); });
    db.prepare("UPDATE users SET recovery=? WHERE id=?").run(JSON.stringify(codes.map((x) => rcHash(userId, x))), userId);
    return codes;
  }
  function useRecovery(u, input) {
    const code = String(input || "").trim().toLowerCase();
    const modern = /^[0-9a-f]{5}(-[0-9a-f]{5}){3}$/.test(code), legacy = /^[0-9a-f]{5}-[0-9a-f]{5}$/.test(code);
    if (!(modern || legacy) || !u.recovery) return false;
    let list; try { list = JSON.parse(u.recovery); } catch { return false; }
    const h = modern ? rcHash(u.id, code) : U.sha256("rc:" + code), i = list.indexOf(h);
    if (i < 0) return false;
    list.splice(i, 1);
    db.prepare("UPDATE users SET recovery=? WHERE id=?").run(JSON.stringify(list), u.id);
    audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: "" }, "auth.recovery_code_used", { type: "user", id: u.id }, { remaining: list.length });
    return true;
  }
  /** TOTP à usage unique : un pas déjà accepté (ou antérieur) est refusé ; la mise à jour est atomique. */
  function useTotp(u, secret, code) {
    const step = U.totpStep(secret, code);
    if (step === null) return false;
    return db.prepare("UPDATE users SET totp_last_step=? WHERE id=? AND (totp_last_step IS NULL OR totp_last_step < ?)").run(step, u.id, step).changes > 0;
  }
  /** Vérifie e-mail + mot de passe (+ TOTP) sans ouvrir de session ; sert à la connexion et au rattachement SSO. */
  function checkLocal(c, { email, password, totp }) {
    email = U.clean(email, 254).toLowerCase();
    throttle(c.ip, email);
    const u = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    const usable = !!(u && u.active && u.pw_hash);
    // même coût de calcul que le compte existe ou non, soit actif ou non, avec ou sans mot de passe local
    const ok = usable ? U.verifyPassword(String(password || ""), u.pw_hash) : U.dummyVerify(String(password || ""));
    if (!ok) { failed(c.ip, email); audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "credentials" }); throw new U.HttpError(401, "Identifiants incorrects."); }
    if (u.totp_enabled) {
      if (!totp) throw Object.assign(new U.HttpError(401, "Code à deux facteurs requis."), { extra: { totp_required: true } });
      const secret = U.tryDecrypt(cfg.secret, u.totp_secret);
      if (secret === null) { audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "totp_unreadable" }); throw new U.HttpError(401, "Le secret de la double authentification de ce compte est illisible (secret applicatif différent de celui d'origine). Demandez à un administrateur de la désactiver (commande reset-totp), puis réactivez-la."); }
      if (!useTotp(u, secret, totp) && !useRecovery(u, totp)) { failed(c.ip, email); audit.log({ actorType: "public", ip: c.ip, label: email }, "auth.login_failed", {}, { reason: "totp" }); throw new U.HttpError(401, "Code à deux facteurs incorrect."); }
    }
    pair.delete(pairKey(c.ip, email));
    if (U.needsRehash(u.pw_hash)) { try { db.prepare("UPDATE users SET pw_hash=? WHERE id=?").run(U.hashPassword(String(password)), u.id); } catch { /* sans gravité : réessayé à la prochaine connexion */ } }
    return u;
  }
  function login(c, body) {
    if (!cfg.localAuth) throw new U.HttpError(403, "Connexion locale désactivée.");
    const u = checkLocal(c, body);
    const csrf = createSession(c, u);
    audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "auth.login", { type: "user", id: u.id }, { method: "local" });
    return { user: pubUser(u), csrf };
  }

  return { newRecoveryCodes, resolve, need, can, actor, login, checkLocal, createSession, destroySession, pubUser, allowedServices, wide, cookieName, SCOPES, userById, sameOrigin };
}
module.exports = { make, SCOPES, ROLE_PERMS };
