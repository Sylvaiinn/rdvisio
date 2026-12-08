"use strict";
/**
 * Connexion par fournisseur d'identité : OIDC générique (Authentik, Keycloak, Entra, Zitadel…) et Google.
 * Modèle repris de BeNote : un compte est identifié par « fournisseur:sub », jamais rattaché par e-mail sans
 * preuve (rattachement explicite par mot de passe local). Google ne donne jamais le rôle administrateur.
 * Configuration : interface (secret chiffré en base) ; les variables OIDC_* ne servent que d'amorçage.
 */
const crypto = require("node:crypto");
const U = require("./util");
const { num } = require("./db");

const GOOGLE_ISSUER = "https://accounts.google.com";
const PATHS = { oidc: { login: "/auth/login", callback: "/auth/callback" }, google: { login: "/auth/google/login", callback: "/auth/google/callback" } };
const MFA_AMR = ["mfa", "otp", "hwk", "swk"];
const ROLES_OIDC = ["none", "staff"];
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
const ID_RE = /^(oidc|google)$/;

function make(app) {
  const { db, cfg, settings, audit, auth } = app;
  const userById = auth.userById;

  /* ---------- configuration ---------- */
  const stored = () => settings.raw("sso") || {};
  function resolve() {
    const s = stored(), out = { allow_unverified_email: !!s.allow_unverified_email, require_provider_mfa: !!s.require_provider_mfa, providers: {}, sources: {}, unreadable: [] };
    const o = s.oidc;
    if (o) {
      out.sources.oidc = "ui";
      const cs = o.secret_enc ? U.tryDecrypt(cfg.secret, o.secret_enc) : "";
      if (cs === null) out.unreadable.push("oidc");
      else if (o.enabled) out.providers.oidc = { id: "oidc", label: o.label || "Connexion SSO", issuer: o.issuer, clientId: o.client_id, clientSecret: cs, scopes: o.scopes || "openid email profile", groupsClaim: o.groups_claim || "groups", adminGroup: o.admin_group || "", staffGroup: o.staff_group || "", defaultRole: o.default_role || "none" };
    } else if (cfg.oidc) {
      out.sources.oidc = "env";
      out.providers.oidc = { id: "oidc", ...cfg.oidc };
    }
    const g = s.google;
    if (g) {
      out.sources.google = "ui";
      const gs = g.secret_enc ? U.tryDecrypt(cfg.secret, g.secret_enc) : "";
      if (gs === null) out.unreadable.push("google");
      else if (g.enabled) out.providers.google = { id: "google", label: "Google", issuer: GOOGLE_ISSUER, clientId: g.client_id, clientSecret: gs, scopes: "openid email profile", domains: g.domains || [], defaultRole: g.default_role || "none" };
    }
    return out;
  }
  /** Boutons de connexion affichés sur la page d'accès. */
  const publicProviders = () => Object.values(resolve().providers).map((p) => ({ id: p.id, label: p.label, url: PATHS[p.id].login }));

  /** Vue pour l'interface : jamais de secret. */
  function view() {
    const r = resolve(), s = stored();
    const o = s.oidc || (cfg.oidc ? { enabled: true, label: cfg.oidc.label, issuer: cfg.oidc.issuer, client_id: cfg.oidc.clientId, secret_enc: cfg.oidc.clientSecret ? "env" : null, scopes: cfg.oidc.scopes, groups_claim: cfg.oidc.groupsClaim, admin_group: cfg.oidc.adminGroup, staff_group: cfg.oidc.staffGroup, default_role: cfg.oidc.defaultRole } : null);
    const g = s.google || null;
    return {
      allow_unverified_email: r.allow_unverified_email, require_provider_mfa: r.require_provider_mfa,
      redirect_uris: { oidc: cfg.publicUrl + PATHS.oidc.callback, google: cfg.publicUrl + PATHS.google.callback },
      oidc: { source: r.sources.oidc || null, enabled: !!(o && o.enabled), label: (o && o.label) || "", issuer: (o && o.issuer) || "", client_id: (o && o.client_id) || "", has_secret: !!(o && o.secret_enc) && !r.unreadable.includes("oidc"), ...(r.unreadable.includes("oidc") ? { secret_unreadable: true, message: "Secret illisible, ressaisissez-le." } : {}), scopes: (o && o.scopes) || "openid email profile", groups_claim: (o && o.groups_claim) || "groups", admin_group: (o && o.admin_group) || "", staff_group: (o && o.staff_group) || "", default_role: (o && o.default_role) || "none" },
      google: { source: r.sources.google || null, enabled: !!(g && g.enabled), client_id: (g && g.client_id) || "", has_secret: !!(g && g.secret_enc) && !r.unreadable.includes("google"), ...(r.unreadable.includes("google") ? { secret_unreadable: true, message: "Secret illisible, ressaisissez-le." } : {}), domains: (g && g.domains) || [], default_role: (g && g.default_role) || "none" },
    };
  }

  const bad = (m) => new U.HttpError(400, m);
  const text = (v, max, label) => { const t = U.clean(v, max); if (typeof v === "string" && v.length > max) throw bad(`${label} trop long.`); return t; };
  function issuerOk(v) {
    let u; try { u = new URL(v); } catch { throw bad("URL de l'émetteur invalide."); }
    const loop = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && loop)) throw bad("L'émetteur doit être en https.");
    if (u.search || u.hash || u.username || u.password) throw bad("URL de l'émetteur invalide.");
    return v.replace(/\/+$/, "");
  }
  /** Valide et enregistre. Un secret absent conserve l'ancien ; les champs inconnus sont refusés. */
  function save(body, ctx) {
    const b = body || {}, s = stored(), changed = [];
    const known = new Set(["allow_unverified_email", "require_provider_mfa", "oidc", "google"]);
    for (const k of Object.keys(b)) if (!known.has(k)) throw bad(`Réglage inconnu : ${k}`);
    for (const k of ["allow_unverified_email", "require_provider_mfa"]) if (k in b) { if (typeof b[k] !== "boolean") throw bad(`Valeur invalide pour ${k}.`); if (!!s[k] !== b[k]) changed.push(k); s[k] = b[k]; }
    if (b.oidc) {
      const o = b.oidc, prev = s.oidc || (cfg.oidc ? { secret_enc: cfg.oidc.clientSecret ? U.encrypt(cfg.secret, cfg.oidc.clientSecret) : null } : {});
      const n = { enabled: !!o.enabled, label: text(o.label, 40, "Libellé") || "Connexion SSO", issuer: o.issuer ? issuerOk(String(o.issuer)) : "", client_id: text(o.client_id, 200, "Identifiant client"),
        secret_enc: o.client_secret ? U.encrypt(cfg.secret, String(o.client_secret).slice(0, 500)) : prev.secret_enc || null,
        scopes: text(o.scopes || "openid email profile", 200, "Scopes"), groups_claim: text(o.groups_claim || "groups", 60, "Claim de groupes"), admin_group: text(o.admin_group, 120, "Groupe administrateur"), staff_group: text(o.staff_group, 120, "Groupe équipe"), default_role: o.default_role || "none" };
      if (!ROLES_OIDC.includes(n.default_role)) throw bad("Rôle par défaut invalide.");
      if (!/(^|\s)openid(\s|$)/.test(n.scopes) || !/^[\w:.\- ]+$/.test(n.scopes)) throw bad("Les scopes doivent contenir « openid ».");
      if (n.enabled && (!n.issuer || !n.client_id || !n.secret_enc)) throw bad("Émetteur, identifiant et secret sont requis pour activer le fournisseur.");
      if (n.enabled && n.default_role === "none" && !n.admin_group && !n.staff_group) throw bad("Sans groupe ni rôle par défaut, personne ne pourrait se connecter.");
      s.oidc = n; changed.push("oidc");
    }
    if (b.google) {
      const g = b.google, prev = s.google || {};
      const domains = [...new Set((Array.isArray(g.domains) ? g.domains : String(g.domains || "").split(/[\s,;]+/)).map((d) => String(d).trim().toLowerCase()).filter(Boolean))];
      if (domains.length > 50 || domains.some((d) => !DOMAIN_RE.test(d))) throw bad("Domaines autorisés invalides (50 au plus).");
      const n = { enabled: !!g.enabled, client_id: text(g.client_id, 200, "Identifiant client"), secret_enc: g.client_secret ? U.encrypt(cfg.secret, String(g.client_secret).slice(0, 500)) : prev.secret_enc || null, domains, default_role: g.default_role || "none" };
      if (!ROLES_OIDC.includes(n.default_role)) throw bad("Rôle par défaut invalide.");
      if (n.client_id && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(n.client_id)) throw bad("L'identifiant client Google se termine par .apps.googleusercontent.com.");
      if (n.enabled && (!n.client_id || !n.secret_enc)) throw bad("Identifiant et secret sont requis pour activer Google.");
      if (n.enabled && n.default_role !== "none" && !n.domains.length) throw bad("Un rôle autre que « aucun » exige au moins un domaine autorisé.");
      s.google = n; changed.push("google");
    }
    settings.put("sso", s);
    audit.log(ctx, "sso.updated", { type: "settings" }, { changed });
    return view();
  }
  function remove(id, ctx) {
    if (!ID_RE.test(id)) throw new U.HttpError(404, "Fournisseur inconnu.");
    const s = stored(); delete s[id];
    // un oidc « retiré » avec amorçage par variables d'environnement reprend la main (documenté dans l'interface)
    settings.put("sso", s); audit.log(ctx, "sso.removed", { type: "settings" }, { provider: id });
    return view();
  }

  /* ---------- OIDC (code + PKCE, sans dépendance) ---------- */
  const disco = new Map();
  const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
  /** Erreur dont le message est court et sans donnée du fournisseur : seule celle-ci peut être montrée à l'administrateur. */
  class SsoError extends Error { constructor(m) { super(m); this.safe = true; } }
  /** Toute redirection (3xx) est un échec : un émetteur ne doit pas nous envoyer ailleurs. Les adresses privées restent permises (IdP sur LAN). */
  async function idpFetch(url, init = {}) {
    const r = await fetch(url, { ...init, redirect: "manual" });
    if (r.type === "opaqueredirect" || (r.status >= 300 && r.status < 400)) throw new SsoError("redirection refusée");
    return r;
  }
  /** https exigé ; http seulement pour une boucle locale quand l'émetteur lui-même y est. Pas d'identifiants dans l'URL. */
  function endpointOk(value, issuer, name) {
    let u, iss; try { u = new URL(String(value)); iss = new URL(issuer); } catch { throw new SsoError(name + " invalide"); }
    if (u.username || u.password) throw new SsoError(name + " invalide");
    const loopOk = u.protocol === "http:" && iss.protocol === "http:" && LOOPBACK.includes(u.hostname) && LOOPBACK.includes(iss.hostname);
    if (u.protocol !== "https:" && !loopOk) throw new SsoError(name + " : https requis");
    return u.toString();
  }
  async function discovery(issuer) {
    const hit = disco.get(issuer);
    if (hit && hit.exp > Date.now()) return hit.doc;
    const r = await idpFetch(issuer + "/.well-known/openid-configuration", { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new SsoError("découverte : HTTP " + r.status);
    let doc; try { doc = await r.json(); } catch { throw new SsoError("découverte : réponse illisible"); }
    if (!doc || String(doc.issuer || "").replace(/\/+$/, "") !== issuer) throw new SsoError("émetteur inattendu");
    if (doc.authorization_endpoint) endpointOk(doc.authorization_endpoint, issuer, "authorization_endpoint");
    if (doc.token_endpoint) endpointOk(doc.token_endpoint, issuer, "token_endpoint");
    if (doc.userinfo_endpoint) endpointOk(doc.userinfo_endpoint, issuer, "userinfo_endpoint");
    disco.set(issuer, { doc, exp: Date.now() + 3600000 });
    return doc;
  }
  const sign = (kind, o) => { const p = U.b64u(JSON.stringify(o)); return p + "." + U.hmac(cfg.secret, kind + ":" + p); };
  function unsign(kind, v) {
    const [p, sig] = String(v || "").split(".");
    if (!p || !sig || !U.safeEqual(sig, U.hmac(cfg.secret, kind + ":" + p))) return null;
    try { const o = JSON.parse(Buffer.from(p, "base64url").toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
  }
  const cookie = (name, value, path, age) => `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${age}${cfg.https ? "; Secure" : ""}`;
  const provider = (id) => { const p = ID_RE.test(id) && resolve().providers[id]; if (!p) throw new U.HttpError(404, "Ce mode de connexion n'est pas activé."); return p; };

  async function start(c, id) {
    if (!app.limiter.hit("sso:" + c.ip, 40, 600000)) throw new U.HttpError(429, "Trop de tentatives.");
    const p = provider(id), d = await discovery(p.issuer);
    const verifier = U.rand(48), state = U.rand(16), nonce = U.rand(16);
    const u = new URL(d.authorization_endpoint);
    const q = { response_type: "code", client_id: p.clientId, redirect_uri: cfg.publicUrl + PATHS[id].callback, scope: p.scopes, state, nonce, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" };
    if (id === "google") q.prompt = "select_account";
    u.search = new URLSearchParams(q).toString();
    c.setHeaders["set-cookie"] = cookie("rdv_oidc", sign("oidc", { id, state, nonce, verifier, exp: Date.now() + 600000 }), "/auth", 600);
    c.redirect(u.toString());
  }

  function roleFor(p, info, groups) {
    if (p.id === "google") {
      const dom = String(info.email || "").split("@")[1] || "";
      const okDomain = p.domains.includes(dom.toLowerCase()) || (info.hd && p.domains.includes(String(info.hd).toLowerCase()));
      return okDomain && p.defaultRole === "staff" ? "staff" : "none";
    }
    if (p.adminGroup && groups.includes(p.adminGroup)) return "admin";
    if (p.staffGroup && groups.includes(p.staffGroup)) return "staff";
    return p.defaultRole === "staff" ? "staff" : "none";
  }

  async function callback(c, id) {
    if (!app.limiter.hit("sso:" + c.ip, 40, 600000)) throw new U.HttpError(429, "Trop de tentatives.");
    const p = provider(id), r = resolve();
    const st = unsign("oidc", c.cookies.rdv_oidc);
    const clear = cookie("rdv_oidc", "", "/auth", 0);
    const fail = (why) => { audit.log({ actorType: "public", ip: c.ip }, "auth.login_failed", {}, { reason: id + "_" + why }); c.setHeaders["set-cookie"] = clear; return c.redirect("/admin?auth_error=" + why); };
    if (!st || st.id !== id || !c.query.code || !U.safeEqual(c.query.state || "", st.state)) return fail("state");
    try {
      const d = await discovery(p.issuer);
      const tr = await idpFetch(d.token_endpoint, { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: c.query.code, redirect_uri: cfg.publicUrl + PATHS[id].callback, client_id: p.clientId, client_secret: p.clientSecret, code_verifier: st.verifier }) });
      if (!tr.ok) return fail("token");
      const tok = await tr.json();
      // L'id_token vient directement du point de terminaison par TLS (OIDC Core §3.1.3.7) : iss/aud/nonce/exp contrôlés, signature non revérifiée.
      const claims = JSON.parse(Buffer.from(String(tok.id_token).split(".")[1], "base64url").toString());
      const aud = [].concat(claims.aud);
      if (String(claims.iss).replace(/\/+$/, "") !== p.issuer || !aud.includes(p.clientId) || claims.nonce !== st.nonce || !Number.isFinite(claims.exp) || claims.exp * 1000 < Date.now() || typeof claims.sub !== "string" || !claims.sub || (aud.length > 1 && claims.azp !== p.clientId)) return fail("claims");
      let info = claims;
      if (d.userinfo_endpoint && tok.access_token) {
        const ur = await idpFetch(d.userinfo_endpoint, { headers: { authorization: "Bearer " + tok.access_token }, signal: AbortSignal.timeout(8000) });
        if (ur.ok) { const ui = await ur.json(); if (ui.sub === claims.sub) info = { ...claims, ...ui }; }
      }
      const groups = [].concat(info[p.groupsClaim] || []);
      const role = roleFor(p, info, groups);
      const sub = String(claims.sub), key = id + ":" + sub;
      const email = U.clean(info.email || "", 254).toLowerCase();
      let u = db.prepare("SELECT * FROM users WHERE oidc_sub=?").get(key);
      if (!u && id === "oidc") { u = db.prepare("SELECT * FROM users WHERE oidc_sub=?").get(sub); if (u) db.prepare("UPDATE users SET oidc_sub=? WHERE id=?").run(key, u.id); } // anciennes liaisons sans préfixe
      const local = !u && U.validEmail(email) ? db.prepare("SELECT * FROM users WHERE email=?").get(email) : null;
      const invited = !!(local && local.active && !local.pw_hash && !local.oidc_sub);
      // Rôle géré dans Équipe (compte invité, rattaché, ou créé via Google) : ni les groupes ni le rôle par défaut ne le gouvernent.
      const managed = !!(u && (id === "google" || u.manual_role)) || invited || (id === "google" && !!local);
      if (role === "none" && !managed) return fail("forbidden");
      // une invitation ne s'accepte que sur une adresse confirmée par le fournisseur, même si l'option générale tolère les autres
      if (id === "google" || invited ? info.email_verified !== true : (info.email_verified !== true && !r.allow_unverified_email)) return fail("email");
      if (id === "oidc" && r.require_provider_mfa && !(Array.isArray(claims.amr) && claims.amr.some((x) => MFA_AMR.includes(x)))) return fail("mfa");
      if (!u) {
        if (!U.validEmail(email)) return fail("email");
        if (local) {
          if (!local.active) return fail("disabled");
          if (invited) {
            const done = db.prepare("UPDATE users SET oidc_sub=?, manual_role=1 WHERE id=? AND oidc_sub IS NULL AND pw_hash IS NULL").run(key, local.id);
            if (!num(done.changes)) return fail("exists");
            u = userById.get(local.id);
            audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "user.invite_accepted", { type: "user", id: u.id }, { provider: id, role: u.role });
          } else {
            if (local.oidc_sub || !local.pw_hash) return fail("exists");
            // rattachement explicite : preuve par le mot de passe local (et la 2FA), jamais automatique
            c.setHeaders["set-cookie"] = [clear, cookie("rdv_link", sign("link", { id, key, email, exp: Date.now() + 600000 }), "/api/admin", 600)];
            return c.redirect("/admin?link=" + id);
          }
        } else {
          const ins = db.prepare("INSERT INTO users(email,name,role,oidc_sub,created_at) VALUES(?,?,?,?,?)").run(email, U.clean(info.name || email, 120), role, key, Date.now());
          u = userById.get(num(ins.lastInsertRowid));
          audit.log({ actorType: "system" }, "user.created", { type: "user", id: u.id }, { via: id, role });
        }
      } else {
        if (!u.active) return fail("disabled");
        // OpenID Connect : l'IdP reste la source de vérité des rôles, sauf pour les comptes dont le rôle est géré dans Équipe.
        if (id === "oidc" && !u.manual_role && u.role !== "owner" && u.role !== role) { db.prepare("UPDATE users SET role=? WHERE id=?").run(role, u.id); db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id); }
        u = userById.get(u.id);
      }
      auth.createSession(c, u);
      audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "auth.login", { type: "user", id: u.id }, { method: id });
      c.setHeaders["set-cookie"] = [c.setHeaders["set-cookie"], clear];
      c.redirect("/admin");
    } catch (e) { process.stderr.write(JSON.stringify({ type: "sso_error", provider: id, error: String(e.message) }) + "\n"); return fail("error"); }
  }

  /** Étape 2 du rattachement : mot de passe local (+ 2FA) pour relier l'identité du fournisseur au compte existant. */
  function link(c) {
    if (!cfg.localAuth) throw new U.HttpError(403, "La connexion locale est désactivée : rattachement impossible.");
    const st = unsign("link", c.cookies.rdv_link);
    if (!st) throw new U.HttpError(400, "La demande de rattachement a expiré. Reconnectez-vous avec le fournisseur.");
    const b = c.body || {};
    const u = auth.checkLocal(c, { email: st.email, password: b.password, totp: b.totp });
    if (u.oidc_sub) throw new U.HttpError(409, "Ce compte est déjà rattaché à une identité.");
    db.prepare("UPDATE users SET oidc_sub=?, manual_role=1 WHERE id=?").run(st.key, u.id);
    audit.log({ actorType: "user", actorId: u.id, label: u.email, ip: c.ip }, "auth.sso_linked", { type: "user", id: u.id }, { provider: st.id });
    const csrf = auth.createSession(c, u);
    c.setHeaders["set-cookie"] = [c.setHeaders["set-cookie"], cookie("rdv_link", "", "/api/admin", 0)];
    return { user: auth.pubUser(userById.get(u.id)), csrf };
  }
  const pendingLink = (c) => { const st = unsign("link", c.cookies.rdv_link); return st ? { provider: st.id, email: st.email } : null; };

  /* ---------- test de la configuration (sans connexion réelle) ---------- */
  async function test(id) {
    if (!ID_RE.test(id)) throw new U.HttpError(404, "Fournisseur inconnu.");
    const s = stored(), checks = [];
    const add = (ok, label, detail = "") => checks.push({ ok, label, detail });
    const conf = id === "google" ? s.google : (s.oidc || (cfg.oidc ? { enabled: true, issuer: cfg.oidc.issuer, client_id: cfg.oidc.clientId, secret_enc: cfg.oidc.clientSecret || null, groups_claim: cfg.oidc.groupsClaim, admin_group: cfg.oidc.adminGroup, staff_group: cfg.oidc.staffGroup } : null));
    if (!conf) { add(false, "Fournisseur non configuré"); return { ok: false, checks }; }
    const issuer = id === "google" ? GOOGLE_ISSUER : conf.issuer;
    add(!!conf.client_id, "Identifiant client renseigné");
    add(!!conf.secret_enc, "Secret client renseigné");
    add(true, "Adresse de retour à déclarer chez le fournisseur", cfg.publicUrl + PATHS[id].callback);
    if (!cfg.https && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(cfg.publicUrl)) add(false, "L'adresse publique n'est pas en https", "La plupart des fournisseurs refusent une adresse de retour en http (hors localhost).");
    try {
      const doc = await discovery(issuer);
      add(true, "Découverte OpenID (.well-known) lisible", issuer);
      add(!!(doc.authorization_endpoint && doc.token_endpoint), "Points de terminaison authorize et token présents");
      const m = doc.code_challenge_methods_supported;
      add(!m || m.includes("S256"), "PKCE S256 accepté", m ? m.join(", ") : "non annoncé (supposé accepté)");
      if (id === "oidc" && (conf.admin_group || conf.staff_group)) {
        const claims = doc.claims_supported;
        add(!claims || claims.includes(conf.groups_claim || "groups"), `Claim « ${conf.groups_claim || "groups"} » annoncé`, claims ? "" : "non annoncé : à vérifier à la première connexion");
        add(!doc.scopes_supported || doc.scopes_supported.includes("profile"), "Scope « profile » disponible");
      }
    } catch (e) { add(false, "Découverte OpenID impossible", e && e.safe ? String(e.message).slice(0, 120) : "Fournisseur injoignable ou réponse invalide (voir les journaux du serveur)."); }
    return { ok: checks.every((x) => x.ok), checks, note: "Le secret client ne peut être vérifié que par une vraie connexion : testez-la dans une fenêtre privée." };
  }

  return { unreadable: () => resolve().unreadable, publicProviders, view, save, remove, start, callback, link, pendingLink, test, resolve, PATHS };
}
module.exports = { make, PATHS };
