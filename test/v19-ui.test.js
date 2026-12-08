"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { boot } = require("./helper");

/* ---------- API : liste des rendez-vous (q, limit, offset, X-Total-Count) ---------- */
let t, S, svc;
const get = (url) => t.api("GET", url, undefined, S);
test.before(async () => {
  t = await boot();
  S = await t.session();
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100 }, S);
  await t.api("POST", "/api/admin/resources", { name: "Salle", availability: [{ weekday: 1, start: "09:00", end: "18:00" }] }, S);
  svc = (await t.api("POST", "/api/admin/services", { name: "Consultation", duration_min: 30 }, S)).json;
  const names = ["Alice Martin", "Bruno Durand", "Chloé Martin", "David 100% Remise", "Eva Petit", "Félix Roux", "Gaëlle Blanc"];
  const base = Date.now() + 5 * 864e5;
  for (let i = 0; i < names.length; i++) {
    const r = await t.api("POST", "/api/admin/bookings", { serviceId: svc.id, start: base + i * 2 * 3600e3, name: names[i], email: `${names[i].split(" ")[0].toLowerCase().replace(/[^a-z]/g, "")}@exemple.fr`, force: true, notify: false }, S);
    assert.equal(r.status, 201, r.text);
  }
  // une annulation pour tester le filtre « actifs »
  const all = (await get("/api/admin/bookings")).json.items;
  await t.api("POST", `/api/admin/bookings/${all[6].id}/cancel`, { reason: "test", notify: false }, S);
});
test.after(async () => { await t.stop(); });

test("rétrocompatible : sans paramètre, même réponse, total dans X-Total-Count", async () => {
  const r = await get("/api/admin/bookings");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json), ["items"]);
  assert.equal(r.json.items.length, 7);
  assert.equal(r.headers.get("x-total-count"), "7");
});

test("limit et offset : pages disjointes, total constant", async () => {
  const p1 = await get("/api/admin/bookings?limit=3&offset=0"), p2 = await get("/api/admin/bookings?limit=3&offset=3"), p3 = await get("/api/admin/bookings?limit=3&offset=6");
  assert.deepEqual([p1.json.items.length, p2.json.items.length, p3.json.items.length], [3, 3, 1]);
  for (const p of [p1, p2, p3]) assert.equal(p.headers.get("x-total-count"), "7");
  const ids = [...p1.json.items, ...p2.json.items, ...p3.json.items].map((b) => b.id);
  assert.equal(new Set(ids).size, 7);
  const beyond = await get("/api/admin/bookings?limit=3&offset=70");
  assert.deepEqual(beyond.json.items, []); assert.equal(beyond.headers.get("x-total-count"), "7");
});

test("q : nom ou e-mail, insensible à la casse, caractères spéciaux littéraux, total filtré", async () => {
  let r = await get("/api/admin/bookings?q=martin");
  assert.equal(r.json.items.length, 2); assert.equal(r.headers.get("x-total-count"), "2");
  r = await get("/api/admin/bookings?q=" + encodeURIComponent("eva@exemple"));
  assert.equal(r.json.items.length, 1); assert.equal(r.json.items[0].name, "Eva Petit");
  r = await get("/api/admin/bookings?q=" + encodeURIComponent("100%"));
  assert.equal(r.json.items.length, 1); assert.equal(r.headers.get("x-total-count"), "1");
  r = await get("/api/admin/bookings?q=" + encodeURIComponent("%"));
  assert.equal(r.json.items.length, 1, "« % » ne doit pas valoir joker");
  r = await get("/api/admin/bookings?q=zzzzz");
  assert.deepEqual(r.json.items, []); assert.equal(r.headers.get("x-total-count"), "0");
  r = await get("/api/admin/bookings?q=martin&limit=1&offset=1");
  assert.equal(r.json.items.length, 1); assert.equal(r.headers.get("x-total-count"), "2");
});

test("status : « active » = confirmés et en attente de paiement ; liste séparée par des virgules", async () => {
  let r = await get("/api/admin/bookings?status=active");
  assert.equal(r.json.items.length, 6); assert.equal(r.headers.get("x-total-count"), "6");
  assert.ok(r.json.items.every((b) => ["confirmed", "pending_payment"].includes(b.status)));
  r = await get("/api/admin/bookings?status=cancelled");
  assert.equal(r.json.items.length, 1); assert.equal(r.headers.get("x-total-count"), "1");
  r = await get("/api/admin/bookings?status=cancelled,confirmed");
  assert.equal(r.headers.get("x-total-count"), "7");
  r = await get("/api/admin/bookings?status=confirmed");
  assert.equal(r.headers.get("x-total-count"), "6");
});

test("le total respecte les limites d'un jeton restreint à des services et exige l'authentification", async () => {
  const anon = await t.api("GET", "/api/admin/bookings");
  assert.equal(anon.status, 401);
  const tok = (await t.api("POST", "/api/admin/tokens", { name: "lecture", scopes: ["read"], service_ids: [svc.id + 999] }, S));
  if (tok.status === 201 || tok.status === 200) {
    const r = await t.api("GET", "/api/admin/bookings", undefined, { token: tok.json.token });
    assert.equal(r.headers.get("x-total-count"), "0"); assert.deepEqual(r.json.items, []);
  }
});

/* ---------- interface : structure du code (pas de DOM de test) ---------- */
const src = fs.readFileSync(path.join(__dirname, "../public/admin.js"), "utf8");
const grab = (re) => { const m = src.match(re); assert.ok(m, "bloc introuvable : " + re); return m[0]; };
const fnBody = (name) => { const i = src.indexOf(name); assert.ok(i >= 0, name); const j = src.indexOf("\nasync function ", i + 10), k = src.indexOf("\nfunction ", i + 10); return src.slice(i, Math.min(...[j, k].filter((x) => x > 0), src.length)); };

test("menu : Offre porte paiement et liste d'attente, Système porte fonctionnement, Apparence reste seule", () => {
  const menuSrc = grab(/const MENU = \[[\s\S]*?\n\];/);
  const MENU = new Function(menuSrc + "\nreturn MENU;")();
  assert.deepEqual(MENU.find((g) => g.id === "offer").tabs, ["services", "resources", "payment", "waitcfg"]);
  assert.deepEqual(MENU.find((g) => g.id === "system").tabs, ["ops", "integrations", "about"]);
  assert.deepEqual(MENU.find((g) => g.id === "look").items, ["settings"]);
});

test("Apparence ne contient plus paiement, fuseau, rappels, liste d'attente ni modèles", () => {
  const body = fnBody("async function settingsPage(el)");
  for (const bad of ["payment_enabled", "waitlist_", "reminders", '"tz"', "Modèles métier", "État de l'instance", "rate"]) assert.ok(!body.includes(bad), "reste dans Apparence : " + bad);
  for (const ok of ["brand_color", "logo", "vocab", "footer", "tagline"]) assert.ok(body.includes(ok), ok);
});

test("pages d'accueil des réglages : champs au bon endroit, aucun renvoi vers l'ancien emplacement", () => {
  assert.ok(fnBody("async function paymentPage(el)").includes("payment_expiry_min"));
  assert.ok(fnBody("async function waitcfgPage(el)").includes("waitlist_hold_hours"));
  const ops = fnBody("async function opsPage(el)");
  for (const k of ["tz", "reminders", "cancel_limit_hours", "État de l'instance", "iCalendar"]) assert.ok(ops.includes(k), k);
  assert.ok(!/Apparence ›|Personnalisation/.test(src), "renvoi obsolète");
  assert.ok(!src.includes('href: "#settings" }, "Apparence'), "lien obsolète");
});

test("fuseau (409 + count) et modèles (409 + items) : confirmation puis renvoi avec confirm:true", () => {
  const put = fnBody("async function putSettings(body)");
  assert.ok(/e\.status !== 409/.test(put) && put.includes("e.data.count") && put.includes("confirm: true") && put.includes("confirmBox"));
  const app = fnBody("async function applyTemplate(t)");
  assert.ok(app.includes("e.data.items") && app.includes("confirm: true") && app.includes("confirmBox"));
});

test("éditeur de service : sections repliables, prix en euros converti en centimes, pas des créneaux", () => {
  const ed = fnBody("async function serviceEditor(s = null)");
  for (const sec of ['"general", "Général"', '"hours", "Horaires et places"', '"payment", "Paiement"', '"providers", "Prestataires"', '"advanced", "Avancé"']) assert.ok(ed.includes(sec), sec);
  assert.ok(ed.includes("slot_step") && ed.includes("Durée du service (défaut)") && ed.includes("sessionStorage"));
  const toCents = new Function(grab(/const toCents = .*;/) + "\nreturn toCents;")();
  assert.equal(toCents("35"), 3500); assert.equal(toCents("35,00"), 3500); assert.equal(toCents("35.10"), 3510); assert.equal(toCents("0.07"), 7);
  assert.equal(toCents(""), 0); assert.equal(toCents("-4"), 0); assert.equal(toCents("abc"), 0);
  assert.ok(!ed.includes('"Prix (en centimes)"'));
});

test("fiche d'un rendez-vous : paiement tardif, bouton Rétablir et marquer payé", () => {
  const d = fnBody("async function bookingDetail(id)");
  assert.ok(d.includes("late_payment") && d.includes("restore-paid") && d.includes("Rétablir et marquer payé"));
});

test("liste des rendez-vous : pagination de 50, total, Précédent et Suivant", () => {
  const b = fnBody("async function bookingsPage(el)"); const all = src;
  assert.ok(all.includes("const BPAGE = 50") && b.includes("offset") && b.includes("Précédent") && b.includes("Suivant") && all.includes("x-total-count"));
});

test("carte Intégrations : 404 = non disponible, secrets vides non envoyés", () => {
  const c = fnBody("async function integCard(el)");
  assert.ok(c.includes("Non disponible") && c.includes("/api/admin/integrations") && c.includes("404"));
  assert.ok(/kind === "secret"\) \{ if \(raw\)/.test(c));
});

test("zéro dépendance : aucune importation externe dans admin.js", () => {
  assert.ok(!/\bimport\s|require\(|https?:\/\/(cdn|unpkg)/.test(src));
});
