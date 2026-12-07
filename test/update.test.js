"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { boot } = require("./helper");
const { parseSemver, compareSemver } = require("../src/update");
const PKG = require("../package.json");

const realFetch = globalThis.fetch;
/** Remplace fetch : tout appel vers un hôte autre que 127.0.0.1 est enregistré et servi par `handler`. */
function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "127.0.0.1") return realFetch(url, init);
    calls.push({ url: String(url), init });
    return handler(u, init, calls.length);
  };
  return calls;
}
const release = (tag, body = "Notes") => new Response(JSON.stringify({ tag_name: tag, body, html_url: "https://github.com/Sylvaiinn/rdvisio/releases/tag/" + tag, published_at: "2026-12-01T10:00:00Z", draft: false, prerelease: false }), { status: 200, headers: { "content-type": "application/json" } });
const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), "rdv-upd-"));
const clearEnv = () => { delete process.env.RDV_UPDATER_DIR; delete process.env.UPDATE_REPO; };
test.afterEach(() => { globalThis.fetch = realFetch; clearEnv(); });

async function setup(env = {}, { enable = true } = {}) {
  const t = await boot(env);
  const S = await t.session();
  const o = { cookie: S.cookie, csrf: S.csrf };
  if (enable) assert.equal((await t.api("PUT", "/api/admin/settings", { update_check: true }, o)).status, 200);
  return { t, S, o };
}

test("semver : comparaison", () => {
  assert.equal(compareSemver("1.5.2", "1.5.1"), 1);
  assert.equal(compareSemver("1.10.0", "1.9.9"), 1);
  assert.equal(compareSemver("v2.0.0", "1.99.99"), 1);
  assert.equal(compareSemver("1.5.1", "1.5.1"), 0);
  assert.equal(compareSemver("1.5.1-rc.1", "1.5.1"), -1);
  assert.equal(compareSemver("1.5.1-rc.2", "1.5.1-rc.10"), -1);
  assert.equal(compareSemver("1.5.1-alpha", "1.5.1-1"), 1);
  assert.equal(compareSemver("1.5.1+build", "1.5.1"), 0);
  assert.equal(compareSemver("1.5", "1.5.1"), null);
  assert.equal(compareSemver("latest", "1.5.1"), null);
  assert.equal(parseSemver("1.2.3.4"), null);
});

test("désactivé par défaut : aucun appel réseau", async () => {
  const calls = stubFetch(() => { throw new Error("ne doit pas être appelé"); });
  const { t, o } = await setup({}, { enable: false });
  try {
    assert.equal((await t.api("GET", "/api/admin/settings", undefined, o)).json.settings.update_check, false);
    const r = await t.api("GET", "/api/admin/update", undefined, o);
    assert.equal(r.status, 200);
    assert.equal(r.json.enabled, false);
    assert.equal(r.json.available, false);
    assert.equal((await t.api("POST", "/api/admin/update/check", {}, o)).status, 409);
    assert.equal((await t.api("POST", "/api/admin/update/apply", {}, o)).status, 409);
    await new Promise((r2) => setTimeout(r2, 100));
    assert.equal(calls.length, 0);
    assert.equal(r.json.current, PKG.version);
  } finally { await t.stop(); }
});

test("vérification : requête minimale, cache 12 h, forçage, version plus récente", async () => {
  const calls = stubFetch(() => release("v9.0.0", "Nouveautés"));
  const { t, o } = await setup();
  try {
    let r = await t.api("POST", "/api/admin/update/check", {}, o);
    assert.equal(r.status, 200);
    assert.equal(r.json.latest, "9.0.0"); assert.equal(r.json.available, true); assert.equal(r.json.up_to_date, false);
    assert.equal(calls.length, 1);
    const c = calls[0];
    assert.equal(c.url, "https://api.github.com/repos/Sylvaiinn/rdvisio/releases/latest");
    assert.equal(c.init.method, "GET"); assert.equal(c.init.redirect, "manual"); assert.ok(c.init.signal);
    assert.ok(c.init.body === undefined);
    const hdr = Object.keys(c.init.headers).map((k) => k.toLowerCase());
    assert.ok(hdr.includes("user-agent"));
    assert.ok(!hdr.includes("authorization") && !hdr.includes("cookie"));
    assert.ok(!JSON.stringify(c.init.headers).includes(PKG.version));
    // le cache sert les lectures suivantes (y compris la page)
    await t.api("GET", "/api/admin/update", undefined, o);
    await t.api("GET", "/api/admin/update", undefined, o);
    await new Promise((r2) => setTimeout(r2, 50));
    assert.equal(calls.length, 1);
    // cache périmé (> 12 h) : nouvel appel
    const raw = t.app.settings.raw("update_cache"); raw.checked_at = Date.now() - 13 * 3600 * 1000; t.app.settings.put("update_cache", raw);
    await t.app.update.check();
    assert.equal(calls.length, 2);
    // « Vérifier maintenant » ignore le cache
    await t.api("POST", "/api/admin/update/check", {}, o);
    assert.equal(calls.length, 3);
    assert.ok(t.app.db.prepare("SELECT 1 FROM audit WHERE action='system.update_check'").get());
  } finally { await t.stop(); }
});

test("même version ou plus ancienne = à jour ; échec réseau garde la dernière version connue", async () => {
  let mode = "same";
  stubFetch(() => (mode === "same" ? release("v" + PKG.version) : mode === "fail" ? new Response("x", { status: 500 }) : release("v0.0.1")));
  const { t, o } = await setup();
  try {
    let r = await t.api("POST", "/api/admin/update/check", {}, o);
    assert.equal(r.json.up_to_date, true); assert.equal(r.json.available, false);
    mode = "fail";
    r = await t.api("POST", "/api/admin/update/check", {}, o);
    assert.match(r.json.error, /500/); assert.equal(r.json.latest, PKG.version);
  } finally { await t.stop(); }
});

test("redirections : jamais hors de api.github.com", async () => {
  const calls = stubFetch((u) => u.hostname === "api.github.com" && u.pathname.startsWith("/repos/")
    ? new Response(null, { status: 301, headers: { location: "https://evil.example.org/x" } }) : release("v9.0.0"));
  const { t, o } = await setup();
  try {
    const r = await t.api("POST", "/api/admin/update/check", {}, o);
    assert.ok(r.json.error); assert.equal(r.json.latest, null);
    assert.deepEqual(calls.map((c) => new URL(c.url).hostname), ["api.github.com"]);
  } finally { await t.stop(); }
  // redirection interne à api.github.com (dépôt renommé) : suivie
  const calls2 = stubFetch((u) => u.pathname.startsWith("/repos/") ? new Response(null, { status: 301, headers: { location: "https://api.github.com/repositories/42/releases/latest" } }) : release("v9.0.0"));
  const s2 = await setup();
  try {
    const r = await s2.t.api("POST", "/api/admin/update/check", {}, s2.o);
    assert.equal(r.json.latest, "9.0.0"); assert.equal(calls2.length, 2);
  } finally { await s2.t.stop(); }
});

test("UPDATE_REPO personnalisé et invalide", async () => {
  const calls = stubFetch(() => release("v9.0.0"));
  const a = await setup({ UPDATE_REPO: "acme/agenda" });
  try { await a.t.api("POST", "/api/admin/update/check", {}, a.o); assert.equal(calls[0].url, "https://api.github.com/repos/acme/agenda/releases/latest"); } finally { await a.t.stop(); }
  const b = await setup({ UPDATE_REPO: "../../etc/passwd" });
  try { const r = await b.t.api("POST", "/api/admin/update/check", {}, b.o); assert.match(r.json.error, /UPDATE_REPO/); assert.equal(calls.length, 1); } finally { await b.t.stop(); }
});

test("bouton masqué sans RDV_UPDATER_DIR ; refus d'apply", async () => {
  stubFetch(() => release("v9.0.0"));
  const { t, o } = await setup();
  try {
    await t.api("POST", "/api/admin/update/check", {}, o);
    const r = await t.api("GET", "/api/admin/update", undefined, o);
    assert.equal(r.json.available, true); assert.equal(r.json.updater_mounted, false); assert.equal(r.json.can_update, false);
    assert.equal((await t.api("POST", "/api/admin/update/apply", {}, o)).status, 409);
  } finally { await t.stop(); }
});

test("apply : dépose la demande, audit, pas de doublon ; pas de bouton si à jour", async () => {
  const dir = mkdir();
  stubFetch(() => release("v9.0.0"));
  const { t, o } = await setup({ RDV_UPDATER_DIR: dir });
  try {
    let r = await t.api("GET", "/api/admin/update", undefined, o);
    assert.equal(r.json.updater_mounted, true);
    await t.api("POST", "/api/admin/update/check", {}, o);
    r = await t.api("GET", "/api/admin/update", undefined, o);
    assert.equal(r.json.can_update, true);
    // sans CSRF : refusé
    assert.equal((await t.api("POST", "/api/admin/update/apply", {}, { cookie: o.cookie })).status, 403);
    r = await t.api("POST", "/api/admin/update/apply", {}, o);
    assert.equal(r.status, 202);
    const req = JSON.parse(fs.readFileSync(path.join(dir, "request.json"), "utf8"));
    assert.equal(req.version, "9.0.0"); assert.equal(req.from, PKG.version); assert.equal(req.requested_by, "owner@example.org");
    assert.deepEqual(Object.keys(req).sort(), ["from", "id", "requested_at", "requested_by", "version"]);
    assert.equal(r.json.can_update, false);
    assert.equal((await t.api("POST", "/api/admin/update/apply", {}, o)).status, 409);
    const a = t.app.db.prepare("SELECT * FROM audit WHERE action='system.update_requested'").get();
    assert.ok(a); assert.equal(a.via_token, 0); assert.match(a.detail, /9\.0\.0/);
    // le fichier d'état du service de l'hôte est relayé, champs filtrés
    fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: "running", version: "9.0.0", message: "Sauvegarde…", secret: "x" }));
    r = await t.api("GET", "/api/admin/update", undefined, o);
    assert.deepEqual(Object.keys(r.json.updater).sort(), ["message", "state", "updated_at", "version"]);
    assert.equal(r.json.updater.state, "running");
  } finally { await t.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
  // version identique : rien à demander
  const dir2 = mkdir();
  stubFetch(() => release("v" + PKG.version));
  const s = await setup({ RDV_UPDATER_DIR: dir2 });
  try {
    assert.equal((await s.t.api("POST", "/api/admin/update/apply", {}, s.o)).status, 409);
    assert.ok(!fs.existsSync(path.join(dir2, "request.json")));
  } finally { await s.t.stop(); fs.rmSync(dir2, { recursive: true, force: true }); }
});

test("refus par jeton d'API (toutes portées) et sans session", async () => {
  const dir = mkdir();
  const calls = stubFetch(() => release("v9.0.0"));
  const { t, o } = await setup({ RDV_UPDATER_DIR: dir });
  try {
    const tok = (await t.api("POST", "/api/admin/tokens", { name: "adm", scopes: ["read", "write", "admin"] }, o)).json.token;
    const before = calls.length;
    for (const [m, u] of [["GET", "/api/admin/update"], ["POST", "/api/admin/update/check"], ["POST", "/api/admin/update/apply"]]) {
      assert.equal((await t.api(m, u, m === "POST" ? {} : undefined, { token: tok })).status, 403, m + " " + u);
    }
    for (const [m, u] of [["GET", "/api/admin/update"], ["POST", "/api/admin/update/apply"]]) assert.equal((await t.api(m, u, m === "POST" ? {} : undefined)).status, 401);
    assert.equal(calls.length, before);
    assert.ok(!fs.existsSync(path.join(dir, "request.json")));
    // pas d'outil MCP de mise à jour
    assert.ok(!/update/i.test(fs.readFileSync(path.join(__dirname, "../src/mcp.js"), "utf8").replace(/updated|update_|\.update\(|UPDATE |updateRow/gi, "")), "aucun outil MCP de mise à jour");
  } finally { await t.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("rôles : administrateur lit mais ne met pas à jour ; personnel exclu", async () => {
  const dir = mkdir();
  stubFetch(() => release("v9.0.0"));
  const { t, o } = await setup({ RDV_UPDATER_DIR: dir });
  try {
    await t.api("POST", "/api/admin/update/check", {}, o);
    const pw = "Un-mot-de-passe-solide-42";
    for (const role of ["admin", "staff"]) {
      assert.equal((await t.api("POST", "/api/admin/users", { email: role + "@example.org", name: "Utilisateur " + role, role, password: pw }, o)).status, 201);
    }
    const login = async (email) => { const r = await t.api("POST", "/api/admin/login", { email, password: pw }); return { cookie: r.headers.get("set-cookie").split(";")[0], csrf: r.json.csrf }; };
    const adm = await login("admin@example.org"), stf = await login("staff@example.org");
    let r = await t.api("GET", "/api/admin/update", undefined, adm);
    assert.equal(r.status, 200); assert.equal(r.json.available, true); assert.equal(r.json.can_update, false);
    assert.equal((await t.api("POST", "/api/admin/update/apply", {}, adm)).status, 403);
    assert.equal((await t.api("POST", "/api/admin/update/check", {}, adm)).status, 200);
    assert.equal((await t.api("GET", "/api/admin/update", undefined, stf)).status, 403);
    assert.equal((await t.api("POST", "/api/admin/update/apply", {}, stf)).status, 403);
    assert.ok(!fs.existsSync(path.join(dir, "request.json")));
  } finally { await t.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("notes de version : texte brut, jamais interprétées comme du HTML", async () => {
  const evil = "<script>alert(1)</script><img src=x onerror=alert(2)> & **gras**";
  stubFetch(() => release("v9.0.0", evil));
  const { t, o } = await setup();
  try {
    await t.api("POST", "/api/admin/update/check", {}, o);
    const r = await t.api("GET", "/api/admin/update", undefined, o);
    assert.equal(r.json.notes, evil);                       // donnée brute, transmise en JSON
    assert.match(r.headers.get("content-type"), /application\/json/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-security-policy"), /script-src 'self'/);
  } finally { await t.stop(); }
  // côté interface : insertion par nœud texte uniquement
  const js = fs.readFileSync(path.join(__dirname, "../public/admin.js"), "utf8");
  const about = js.slice(js.indexOf("À propos et mise à jour"));
  assert.ok(about.includes("u.notes") && !/innerHTML|insertAdjacentHTML|outerHTML/.test(about));
  assert.ok(!/innerHTML\s*=\s*[^;]*notes/.test(js));
});

test("le conteneur n'a jamais accès à Docker", () => {
  const root = path.join(__dirname, "..");
  const docker = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
  const compose = fs.readFileSync(path.join(root, "compose.yaml"), "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  for (const txt of [docker, compose]) assert.ok(!/docker\.sock|privileged|SYS_ADMIN|docker-cli|apk add[^\n]*docker/i.test(txt));
  assert.match(compose, /cap_drop: \[ALL\]/); assert.match(compose, /no-new-privileges/);
  assert.match(compose, /image: \$\{RDV_IMAGE:-rdv:/);
});
