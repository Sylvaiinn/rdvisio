"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { boot } = require("./helper");

/** Faux fournisseurs : fetch est intercepté pour idp.test (OIDC) et les adresses de Google ; le reste passe. */
function fakeIdps() {
  const real = globalThis.fetch;
  const st = { nonce: null, challenge: null, claims: {}, userinfo: {}, amr: undefined, calls: [] };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const GOOGLE = { issuer: "https://accounts.google.com", authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth", token_endpoint: "https://oauth2.googleapis.com/token", userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo" };
  const IDP = { issuer: "https://idp.test", authorization_endpoint: "https://idp.test/authorize", token_endpoint: "https://idp.test/token", userinfo_endpoint: "https://idp.test/userinfo", code_challenge_methods_supported: ["S256"], claims_supported: ["sub", "email", "groups"], scopes_supported: ["openid", "email", "profile"] };
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    const which = u.host === "idp.test" ? "idp" : ["accounts.google.com", "oauth2.googleapis.com", "openidconnect.googleapis.com"].includes(u.host) ? "google" : null;
    if (!which) return real(url, init);
    st.calls.push(which + u.pathname);
    if (u.pathname === "/.well-known/openid-configuration") return json(which === "google" ? GOOGLE : IDP);
    if (u.pathname === "/token") {
      const p = new URLSearchParams(String(init.body));
      if (crypto.createHash("sha256").update(p.get("code_verifier")).digest("base64url") !== st.challenge) return json({}, 400);
      st.lastSecret = p.get("client_secret");
      const claims = { iss: which === "google" ? GOOGLE.issuer : IDP.issuer, aud: p.get("client_id"), nonce: st.nonce, exp: Math.floor(Date.now() / 1000) + 600, ...st.claims };
      if (st.amr) claims.amr = st.amr;
      return json({ access_token: "at", id_token: `${enc({ alg: "none" })}.${enc(claims)}.x` });
    }
    if (u.pathname === "/userinfo" || u.pathname === "/v1/userinfo") return json({ sub: st.claims.sub, ...st.userinfo });
    return json({}, 404);
  };
  return { st, restore: () => { globalThis.fetch = real; } };
}

async function login(t, idps, path, claims, { userinfo = {}, amr } = {}) {
  Object.assign(idps.st, { claims, userinfo, amr });
  const r = await t.api("GET", path);
  assert.equal(r.status, 302, "départ de la connexion : " + r.text);
  const loc = new URL(r.headers.get("location"));
  idps.st.nonce = loc.searchParams.get("nonce"); idps.st.challenge = loc.searchParams.get("code_challenge");
  const cookie = r.headers.get("set-cookie").split(";")[0];
  const cb = await t.api("GET", `${new URL(loc.searchParams.get("redirect_uri")).pathname}?code=x&state=${loc.searchParams.get("state")}`, undefined, { cookie });
  return { loc, cb, to: cb.headers.get("location"), cookies: cb.headers.getSetCookie().map((c) => c.split(";")[0]) };
}
const sid = (r) => r.cookies.find((c) => /rdv_sid/.test(c));

test("SSO : configuration par l'interface, secret chiffré, validations", async () => {
  const t = await boot(); const idps = fakeIdps();
  try {
    const s = await t.session(); const A = { cookie: s.cookie, csrf: s.csrf };
    assert.deepEqual((await t.api("GET", "/api/public/config")).json.auth.providers, []);
    // validations
    let r = await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "http://idp.example.org", client_id: "cid", client_secret: "s", default_role: "staff" } }, A);
    assert.equal(r.status, 400); assert.match(r.json.error, /https/);
    r = await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", default_role: "staff" } }, A);
    assert.equal(r.status, 400, "secret requis pour activer");
    r = await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", client_secret: "s" } }, A);
    assert.equal(r.status, 400, "ni groupe ni rôle par défaut : verrou");
    r = await t.api("PUT", "/api/admin/sso", { google: { enabled: true, client_id: "123-abc.apps.googleusercontent.com", client_secret: "g", default_role: "staff", domains: [] } }, A);
    assert.equal(r.status, 400); assert.match(r.json.error, /domaine/);
    r = await t.api("PUT", "/api/admin/sso", { google: { client_id: "pas-un-client-google", domains: ["gmail.com"] } }, A);
    assert.equal(r.status, 400);
    r = await t.api("PUT", "/api/admin/sso", { inconnu: 1 }, A); assert.equal(r.status, 400);
    r = await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", client_secret: "sec-ultra-secret", admin_group: "rdv-admins", staff_group: "rdv-staff", default_role: "none", label: "Mon SSO" } }, A);
    assert.equal(r.status, 200);
    assert.ok(r.json.oidc.has_secret); assert.equal(r.json.oidc.source, "ui");
    assert.ok(!JSON.stringify(r.json).includes("sec-ultra-secret"), "le secret n'est jamais renvoyé");
    assert.ok(!(await t.api("GET", "/api/admin/sso", undefined, A)).text.includes("sec-ultra-secret"));
    assert.ok(!t.app.db.prepare("SELECT value FROM settings WHERE key='sso'").get().value.includes("sec-ultra-secret"), "secret chiffré en base");
    assert.ok(!(await t.api("GET", "/api/admin/settings", undefined, A)).text.includes("secret_enc"));
    assert.deepEqual((await t.api("GET", "/api/public/config")).json.auth.providers, [{ id: "oidc", label: "Mon SSO", url: "/auth/login" }]);
    // réservé à la session d'un administrateur
    assert.equal((await t.api("GET", "/api/admin/sso")).status, 401);
    // le secret absent conserve l'ancien
    r = await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", admin_group: "rdv-admins", label: "Mon SSO" } }, A);
    assert.equal(r.status, 200);
    const ev = t.app.db.prepare("SELECT detail FROM audit WHERE action='sso.updated'").all();
    assert.ok(ev.length >= 2); assert.ok(!ev.some((e) => /secret/i.test(e.detail)));
    // test de configuration
    r = await t.api("POST", "/api/admin/sso/oidc/test", {}, A);
    assert.equal(r.json.ok, true, JSON.stringify(r.json.checks));
    assert.ok(r.json.checks.some((c) => c.detail.endsWith("/auth/callback")));
  } finally { idps.restore(); await t.stop(); }
});

test("SSO OIDC : e-mail non vérifié, double authentification du fournisseur, rôles par groupe", async () => {
  const t = await boot(); const idps = fakeIdps();
  try {
    const s = await t.session(); const A = { cookie: s.cookie, csrf: s.csrf };
    await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", client_secret: "sec", admin_group: "rdv-admins", staff_group: "rdv-staff" } }, A);
    const base = { sub: "u1", email: "alice@example.org", name: "Alice", email_verified: false };
    let r = await login(t, idps, "/auth/login", base, { userinfo: { groups: ["rdv-staff"], email: "alice@example.org", email_verified: false } });
    assert.match(r.to, /auth_error=email/, "refusé par défaut");
    await t.api("PUT", "/api/admin/sso", { allow_unverified_email: true }, A);
    r = await login(t, idps, "/auth/login", base, { userinfo: { groups: ["rdv-staff"], email: "alice@example.org", email_verified: false } });
    assert.equal(r.to, "/admin");
    assert.equal(t.app.db.prepare("SELECT role,oidc_sub FROM users WHERE email='alice@example.org'").get().oidc_sub, "oidc:u1", "sub préfixé par le fournisseur");
    assert.equal((await t.api("GET", "/api/admin/me", undefined, { cookie: sid(r) })).json.user.role, "staff");
    // le groupe change : le rôle suit le fournisseur
    r = await login(t, idps, "/auth/login", base, { userinfo: { groups: ["rdv-admins"], email_verified: false } });
    assert.equal(t.app.db.prepare("SELECT role FROM users WHERE email='alice@example.org'").get().role, "admin");
    // hors groupe, rôle par défaut « aucun »
    r = await login(t, idps, "/auth/login", { ...base, sub: "u2", email: "bob@example.org" }, { userinfo: { groups: [] } });
    assert.match(r.to, /auth_error=forbidden/);
    // double authentification exigée
    await t.api("PUT", "/api/admin/sso", { require_provider_mfa: true }, A);
    r = await login(t, idps, "/auth/login", base, { userinfo: { groups: ["rdv-admins"] }, amr: ["pwd"] });
    assert.match(r.to, /auth_error=mfa/);
    r = await login(t, idps, "/auth/login", base, { userinfo: { groups: ["rdv-admins"] }, amr: ["pwd", "mfa"] });
    assert.equal(r.to, "/admin");
    // le secret du client a bien été transmis déchiffré
    assert.equal(idps.st.lastSecret, "sec");
  } finally { idps.restore(); await t.stop(); }
});

test("SSO : rattachement explicite à un compte local (mot de passe + 2FA), jamais automatique", async () => {
  const t = await boot(); const idps = fakeIdps();
  try {
    const s = await t.session("owner@example.org", "Un-mot-de-passe-solide-42"); const A = { cookie: s.cookie, csrf: s.csrf };
    await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", client_secret: "sec", staff_group: "rdv-staff" } }, A);
    const claims = { sub: "o1", email: "owner@example.org", name: "Proprio", email_verified: true };
    const ui = { userinfo: { groups: ["rdv-staff"] } };
    let r = await login(t, idps, "/auth/login", claims, ui);
    assert.equal(r.to, "/admin?link=oidc");
    assert.ok(!sid(r), "aucune session ouverte avant la preuve");
    assert.equal(t.app.db.prepare("SELECT oidc_sub FROM users WHERE email='owner@example.org'").get().oidc_sub, null);
    const linkCookie = r.cookies.find((c) => c.startsWith("rdv_link="));
    const L = { cookie: linkCookie };
    assert.deepEqual((await t.api("GET", "/api/admin/sso/pending-link", undefined, L)).json.pending, { provider: "oidc", email: "owner@example.org" });
    assert.equal((await t.api("GET", "/api/admin/sso/pending-link")).json.pending, null);
    // mauvais mot de passe, cookie falsifié
    assert.equal((await t.api("POST", "/api/admin/sso/link", { password: "mauvais" }, L)).status, 401);
    assert.equal((await t.api("POST", "/api/admin/sso/link", { password: "Un-mot-de-passe-solide-42" }, { cookie: "rdv_link=forge.forge" })).status, 400);
    // bon mot de passe
    const ok = await t.api("POST", "/api/admin/sso/link", { password: "Un-mot-de-passe-solide-42" }, L);
    assert.equal(ok.status, 200); assert.equal(ok.json.user.role, "owner", "le rôle local est conservé"); assert.equal(ok.json.user.sso, true);
    assert.ok(ok.headers.getSetCookie().some((c) => c.startsWith("rdv_sid") || c.includes("rdv_sid")));
    assert.equal(t.app.db.prepare("SELECT oidc_sub FROM users WHERE email='owner@example.org'").get().oidc_sub, "oidc:o1");
    assert.ok(t.app.db.prepare("SELECT 1 FROM audit WHERE action='auth.sso_linked'").get());
    // ensuite : connexion directe, rôle owner conservé
    r = await login(t, idps, "/auth/login", claims, ui);
    assert.equal(r.to, "/admin");
    assert.equal(t.app.db.prepare("SELECT role FROM users WHERE email='owner@example.org'").get().role, "owner");
    // un autre sub avec la même adresse : refusé (déjà rattaché)
    r = await login(t, idps, "/auth/login", { ...claims, sub: "o2" }, ui);
    assert.match(r.to, /auth_error=exists/);
  } finally { idps.restore(); await t.stop(); }
});

test("SSO Google : domaines autorisés, e-mail vérifié obligatoire, jamais administrateur", async () => {
  const t = await boot(); const idps = fakeIdps();
  try {
    const s = await t.session(); const A = { cookie: s.cookie, csrf: s.csrf };
    const cid = "123-abc.apps.googleusercontent.com";
    let r = await t.api("PUT", "/api/admin/sso", { google: { enabled: true, client_id: cid, client_secret: "gsec", default_role: "staff", domains: ["Gmail.com", "mon-entreprise.fr"] } }, A);
    assert.equal(r.status, 200); assert.deepEqual(r.json.google.domains, ["gmail.com", "mon-entreprise.fr"]);
    assert.ok(r.json.redirect_uris.google.endsWith("/auth/google/callback"));
    assert.ok((await t.api("GET", "/api/public/config")).json.auth.providers.some((p) => p.id === "google" && p.url === "/auth/google/login"));
    const g = { sub: "g1", email: "carol@gmail.com", name: "Carol", email_verified: true };
    r = await login(t, idps, "/auth/google/login", g);
    assert.equal(r.loc.hostname, "accounts.google.com"); assert.equal(r.loc.searchParams.get("client_id"), cid);
    assert.ok(r.loc.searchParams.get("redirect_uri").endsWith("/auth/google/callback"));
    assert.equal(r.to, "/admin");
    const u = t.app.db.prepare("SELECT role,oidc_sub FROM users WHERE email='carol@gmail.com'").get();
    assert.deepEqual({ ...u }, { role: "staff", oidc_sub: "google:g1" });
    // domaine non autorisé
    r = await login(t, idps, "/auth/google/login", { ...g, sub: "g2", email: "dave@autre.org" });
    assert.match(r.to, /auth_error=forbidden/);
    // e-mail non vérifié : refusé même si l'option générale est active
    await t.api("PUT", "/api/admin/sso", { allow_unverified_email: true }, A);
    r = await login(t, idps, "/auth/google/login", { ...g, sub: "g3", email: "eve@gmail.com", email_verified: false });
    assert.match(r.to, /auth_error=email/);
    // le départ OIDC n'existe pas tant qu'il n'est pas activé ; l'état d'un fournisseur ne sert pas à l'autre
    assert.equal((await t.api("GET", "/auth/login")).status, 404);
    // rôle par défaut Google « aucun » : tout est refusé
    await t.api("PUT", "/api/admin/sso", { google: { enabled: true, client_id: cid, default_role: "none", domains: ["gmail.com"] } }, A);
    r = await login(t, idps, "/auth/google/login", { ...g, sub: "g4", email: "fred@gmail.com" });
    assert.match(r.to, /auth_error=forbidden/);
    // un compte local existant peut se rattacher même si le rôle par défaut Google est « aucun » (preuve par mot de passe)
    r = await login(t, idps, "/auth/google/login", { ...g, sub: "g5", email: "owner@example.org" });
    assert.equal(r.to, "/admin?link=google");
    // Google ne peut pas donner admin : impossible par validation du rôle
    assert.equal((await t.api("PUT", "/api/admin/sso", { google: { enabled: true, client_id: cid, default_role: "admin", domains: ["gmail.com"] } }, A)).status, 400);
    // retrait de la configuration
    assert.equal((await t.api("DELETE", "/api/admin/sso/google", undefined, A)).json.google.source, null);
  } finally { idps.restore(); await t.stop(); }
});

test("Invitation : compte sans mot de passe, ouvert par un fournisseur qui confirme l'adresse", async () => {
  const t = await boot(); const idps = fakeIdps();
  try {
    const s = await t.session(); const A = { cookie: s.cookie, csrf: s.csrf };
    // sans fournisseur actif, une invitation n'aurait aucun sens
    let r = await t.api("POST", "/api/admin/users", { name: "Hélène", email: "helene@example.org", role: "admin" }, A);
    assert.equal(r.status, 400);
    await t.api("PUT", "/api/admin/sso", { allow_unverified_email: true, oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", client_secret: "sec", staff_group: "rdv-staff" }, google: { enabled: true, client_id: "123-abc.apps.googleusercontent.com", client_secret: "g", domains: ["gmail.com"], default_role: "none" } }, A);
    r = await t.api("POST", "/api/admin/users", { name: "Hélène", email: "helene@example.org", role: "admin" }, A);
    assert.equal(r.status, 201); assert.equal(r.json.invited, true); assert.equal(r.json.role, "admin");
    assert.equal((await t.api("POST", "/api/admin/login", { email: "helene@example.org", password: "n'importe-quoi-12345" })).status, 401, "pas de connexion locale sans mot de passe");
    // adresse non vérifiée : refusée même si l'option générale tolère les autres
    const claims = { sub: "h1", email: "helene@example.org", name: "Hélène", email_verified: false };
    let l = await login(t, idps, "/auth/login", claims, { userinfo: { groups: [] } });
    assert.match(l.to, /auth_error=email/);
    assert.equal(t.app.db.prepare("SELECT oidc_sub FROM users WHERE email='helene@example.org'").get().oidc_sub, null);
    // adresse vérifiée, aucun groupe : l'invitation suffit, le rôle choisi s'applique
    l = await login(t, idps, "/auth/login", { ...claims, email_verified: true }, { userinfo: { groups: [] } });
    assert.equal(l.to, "/admin");
    const me = await t.api("GET", "/api/admin/me", undefined, { cookie: sid(l) });
    assert.equal(me.json.user.role, "admin"); assert.equal(me.json.user.sso, true);
    assert.ok(t.app.db.prepare("SELECT 1 FROM audit WHERE action='user.invite_accepted'").get());
    // reconnexion : le rôle géré dans Équipe n'est pas écrasé par les groupes
    l = await login(t, idps, "/auth/login", { ...claims, email_verified: true }, { userinfo: { groups: ["rdv-staff"] } });
    assert.equal(t.app.db.prepare("SELECT role FROM users WHERE email='helene@example.org'").get().role, "admin");
    // une autre identité ne peut pas reprendre une invitation déjà acceptée
    l = await login(t, idps, "/auth/login", { ...claims, sub: "h2", email_verified: true }, { userinfo: { groups: ["rdv-staff"] } });
    assert.match(l.to, /auth_error=exists/);
    // désactivation = fin d'accès
    const id = t.app.db.prepare("SELECT id FROM users WHERE email='helene@example.org'").get().id;
    await t.api("PATCH", "/api/admin/users/" + id, { active: false }, A);
    l = await login(t, idps, "/auth/login", { ...claims, email_verified: true }, { userinfo: { groups: ["rdv-staff"] } });
    assert.match(l.to, /auth_error=disabled/);
    // Google : invitation hors des domaines autorisés, rôle par défaut « aucun »
    r = await t.api("POST", "/api/admin/users", { name: "Ivan", email: "ivan@autre.org", role: "staff" }, A);
    assert.equal(r.status, 201);
    l = await login(t, idps, "/auth/google/login", { sub: "i1", email: "ivan@autre.org", name: "Ivan", email_verified: true });
    assert.equal(l.to, "/admin");
    assert.equal(t.app.db.prepare("SELECT role,oidc_sub FROM users WHERE email='ivan@autre.org'").get().oidc_sub, "google:i1");
    // la personne non invitée reste refusée
    l = await login(t, idps, "/auth/google/login", { sub: "i2", email: "judith@autre.org", name: "Judith", email_verified: true });
    assert.match(l.to, /auth_error=forbidden/);
  } finally { idps.restore(); await t.stop(); }
});

test("Durcissement : rôle modifié dans Équipe conservé, claims stricts, e-mail non confirmé", async () => {
  const t = await boot(); const idps = fakeIdps();
  try {
    const s = await t.session(); const A = { cookie: s.cookie, csrf: s.csrf };
    await t.api("PUT", "/api/admin/sso", { oidc: { enabled: true, issuer: "https://idp.test", client_id: "cid", client_secret: "sec", admin_group: "rdv-admins", staff_group: "rdv-staff" }, allow_unverified_email: true }, A);
    const c = { sub: "k1", email: "k@example.org", name: "K", email_verified: true };
    let l = await login(t, idps, "/auth/login", c, { userinfo: { groups: ["rdv-admins"] } });
    assert.equal(l.to, "/admin");
    const id = t.app.db.prepare("SELECT id FROM users WHERE email='k@example.org'").get().id;
    await t.api("PATCH", "/api/admin/users/" + id, { role: "staff" }, A);
    await login(t, idps, "/auth/login", c, { userinfo: { groups: ["rdv-admins"] } });
    assert.equal(t.app.db.prepare("SELECT role FROM users WHERE id=?").get(id).role, "staff", "la rétrogradation n'est pas annulée");
    // claim exp absent / sub absent : refusé
    l = await login(t, idps, "/auth/login", { ...c, sub: "k2", email: "k2@example.org", exp: null }, { userinfo: { groups: ["rdv-staff"] } });
    assert.match(l.to, /auth_error=claims/);
    // e-mail_verified absent : refusé tant que l'option n'est pas activée
    await t.api("PUT", "/api/admin/sso", { allow_unverified_email: false }, A);
    l = await login(t, idps, "/auth/login", { sub: "k3", email: "k3@example.org", name: "K3" }, { userinfo: { groups: ["rdv-staff"] } });
    assert.match(l.to, /auth_error=email/);
  } finally { idps.restore(); await t.stop(); }
});
