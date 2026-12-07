"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./helper");

/** Faux IdP configurable : fetch intercepté pour idp.test / 127.0.0.1:9 ; enregistre l'option redirect de chaque appel. */
function fakeIdp(over = {}) {
  const real = globalThis.fetch;
  const st = { calls: [], redirect: null, doc: {}, tokenStatus: 200, secretBody: "CORPS-SECRET-DU-FOURNISSEUR" };
  const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.host !== "idp.test" && u.host !== "localhost:9") return real(url, init);
    st.calls.push({ path: u.pathname, redirect: init.redirect });
    const origin = u.origin;
    if (u.pathname === "/.well-known/openid-configuration") {
      if (st.discoveryRedirect) return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
      if (st.discoveryThrows) throw new Error(st.secretBody);
      return json({ issuer: origin, authorization_endpoint: origin + "/authorize", token_endpoint: origin + "/token", userinfo_endpoint: origin + "/userinfo", ...st.doc });
    }
    if (u.pathname === "/token") {
      if (st.tokenRedirect) return new Response(null, { status: 307, headers: { location: "http://evil.test/" } });
      const claims = { iss: origin, aud: "cid", nonce: st.nonce, exp: Math.floor(Date.now() / 1000) + 600, sub: "u1", email: "a@example.org", email_verified: true };
      const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
      return json({ access_token: "at", id_token: `${enc({ alg: "none" })}.${enc(claims)}.x` });
    }
    if (u.pathname === "/userinfo") return st.userinfoRedirect ? new Response(null, { status: 302, headers: { location: "http://evil.test/" } }) : json({ sub: "u1", groups: ["staff"] });
    return json({}, 404);
  };
  return { st, restore: () => { globalThis.fetch = real; } };
}
const conf = (issuer) => ({ oidc: { enabled: true, issuer, client_id: "cid", client_secret: "s", staff_group: "staff" } });
async function begin(t, idp) {
  const r = await t.api("GET", "/auth/login");
  if (r.status !== 302) return { r };
  const loc = new URL(r.headers.get("location"));
  idp.st.nonce = loc.searchParams.get("nonce");
  const cookie = r.headers.get("set-cookie").split(";")[0];
  const cb = await t.api("GET", `/auth/callback?code=x&state=${loc.searchParams.get("state")}`, undefined, { cookie });
  return { r, cb };
}

test("D10 : émetteur avec identifiants refusé (utilisateur:mot de passe, mot de passe seul)", async () => {
  const t = await boot();
  try {
    const S = await t.session(), A = { cookie: S.cookie, csrf: S.csrf };
    for (const iss of ["https://user:pass@idp.test", "https://:pass@idp.test", "https://user@idp.test", "https://user:@idp.test"]) {
      const r = await t.api("PUT", "/api/admin/sso", conf(iss), A);
      assert.equal(r.status, 400, iss);
    }
    assert.equal((await t.api("PUT", "/api/admin/sso", conf("https://idp.test"), A)).status, 200);
  } finally { await t.stop(); }
});

test("D10 : variables OIDC_ISSUER avec identifiants refusées au chargement", async () => {
  const keep = { ...process.env };
  try {
    const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "rdv-cfg-"));
    const load = (issuer) => { process.env.DATA_DIR = dir; process.env.OIDC_ISSUER = issuer; process.env.OIDC_CLIENT_ID = "cid"; delete require.cache[require.resolve("../src/config")]; return require("../src/config").load(); };
    for (const iss of ["https://u:p@idp.test", "https://:p@idp.test", "https://u@idp.test/"]) assert.throws(() => load(iss), /identifiants/, iss);
    assert.equal(load("https://idp.test/").oidc.issuer, "https://idp.test");
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); delete require.cache[require.resolve("../src/config")]; }
});

test("D10 : fetch en redirect:'manual' ; toute redirection est un échec (découverte, jeton, userinfo)", async () => {
  const t = await boot(), idp = fakeIdp();
  try {
    const S = await t.session(), A = { cookie: S.cookie, csrf: S.csrf };
    await t.api("PUT", "/api/admin/sso", conf("https://idp.test"), A);
    // chemin nominal : tous les appels sont en manual
    let { cb } = await begin(t, idp);
    assert.equal(cb.headers.get("location"), "/admin");
    assert.ok(idp.st.calls.length >= 3 && idp.st.calls.every((c) => c.redirect === "manual"), JSON.stringify(idp.st.calls));
    // redirection au jeton
    idp.st.tokenRedirect = true; ({ cb } = await begin(t, idp));
    assert.match(cb.headers.get("location"), /auth_error=error/);
    idp.st.tokenRedirect = false;
    // redirection à userinfo : échec de la connexion (pas de suivi silencieux)
    idp.st.userinfoRedirect = true; ({ cb } = await begin(t, idp));
    assert.match(cb.headers.get("location"), /auth_error=error/);
    idp.st.userinfoRedirect = false;
    // redirection à la découverte : test de configuration en échec, détail générique
    const t2 = await boot();
    try {
      const S2 = await t2.session(), A2 = { cookie: S2.cookie, csrf: S2.csrf };
      await t2.api("PUT", "/api/admin/sso", conf("https://idp.test"), A2);
      idp.st.discoveryRedirect = true;
      const r = await t2.api("POST", "/api/admin/sso/oidc/test", {}, A2);
      assert.equal(r.json.ok, false);
      assert.ok(r.json.checks.some((c) => !c.ok && /redirection/.test(c.detail)));
    } finally { await t2.stop(); }
  } finally { idp.restore(); await t.stop(); }
});

test("D10 : endpoints https exigés ; http toléré seulement en boucle locale si l'émetteur y est ; LAN privé permis", async () => {
  const t = await boot(), idp = fakeIdp();
  try {
    const S = await t.session(), A = { cookie: S.cookie, csrf: S.csrf };
    await t.api("PUT", "/api/admin/sso", conf("https://idp.test"), A);
    for (const k of ["authorization_endpoint", "token_endpoint", "userinfo_endpoint"]) {
      idp.st.doc = { [k]: "http://idp.test/x" };
      const t2 = await boot();
      try {
        const S2 = await t2.session(), A2 = { cookie: S2.cookie, csrf: S2.csrf };
        await t2.api("PUT", "/api/admin/sso", conf("https://idp.test"), A2);
        const r = await t2.api("POST", "/api/admin/sso/oidc/test", {}, A2);
        assert.equal(r.json.ok, false, k);
        assert.ok(r.json.checks.some((c) => c.detail.includes(k) && /https/.test(c.detail)), k + JSON.stringify(r.json.checks));
        assert.ok((await t2.api("GET", "/auth/login")).status >= 400, "le départ de connexion est refusé : " + k);
      } finally { await t2.stop(); }
    }
    // émetteur https dont les endpoints sont en http sur localhost : refusé (l'émetteur n'est pas en boucle locale)
    idp.st.doc = { token_endpoint: "http://localhost:9/token" };
    let r = await t.api("POST", "/api/admin/sso/oidc/test", {}, A);
    assert.equal(r.json.ok, false);
    // émetteur http://localhost:9 + endpoints sur le même hôte : accepté
    idp.st.doc = {};
    const t3 = await boot();
    try {
      const S3 = await t3.session(), A3 = { cookie: S3.cookie, csrf: S3.csrf };
      assert.equal((await t3.api("PUT", "/api/admin/sso", conf("http://localhost:9"), A3)).status, 200);
      r = await t3.api("POST", "/api/admin/sso/oidc/test", {}, A3);
      assert.equal(r.json.ok, true, JSON.stringify(r.json.checks));
    } finally { await t3.stop(); }
    // adresses privées : toujours permises (IdP sur LAN) — https://192.168.1.10 passe la validation de l'émetteur
    for (const iss of ["https://192.168.1.10", "https://10.0.0.5:8443", "https://idp.lan"]) {
      assert.equal((await t.api("PUT", "/api/admin/sso", conf(iss), A)).status, 200, iss);
    }
  } finally { idp.restore(); await t.stop(); }
});

test("D10 : le test de configuration ne renvoie ni message d'exception brut ni corps de réponse", async () => {
  const t = await boot(), idp = fakeIdp();
  try {
    const S = await t.session(), A = { cookie: S.cookie, csrf: S.csrf };
    await t.api("PUT", "/api/admin/sso", conf("https://idp.test"), A);
    idp.st.discoveryThrows = true;
    const r = await t.api("POST", "/api/admin/sso/oidc/test", {}, A);
    assert.equal(r.json.ok, false);
    assert.ok(!r.text.includes(idp.st.secretBody), "message brut absent de la réponse");
    const bad = r.json.checks.find((c) => !c.ok);
    assert.match(bad.detail, /injoignable|invalide/);
    assert.ok(bad.detail.length <= 120);
  } finally { idp.restore(); await t.stop(); }
});
