"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./helper");
const U = require("../src/util");
const H = require("../src/holidays");
const { inPeriod } = require("../src/closures");

const iso = (code, y) => H.holidaysOnYear(code, y).map((h) => h.date);
const byId = (code, y) => Object.fromEntries(H.holidaysOnYear(code, y).map((h) => [h.id, h.date]));

test("Pâques : dates connues (grégorien)", () => {
  const known = { 1961: "04-02", 2000: "04-23", 2019: "04-21", 2024: "03-31", 2025: "04-20", 2026: "04-05", 2027: "03-28", 2038: "04-25", 2285: "03-22" };
  for (const [y, md] of Object.entries(known)) {
    const e = H.easter(+y);
    assert.equal(`${String(e.m).padStart(2, "0")}-${String(e.d).padStart(2, "0")}`, md, `Pâques ${y}`);
  }
});

test("fériés mobiles dérivés de Pâques (FR 2024, 2025, 2026)", () => {
  const f24 = byId("FR", 2024), f25 = byId("FR", 2025), f26 = byId("FR", 2026);
  assert.equal(f24["easter-monday"], "2024-04-01"); assert.equal(f24.ascension, "2024-05-09"); assert.equal(f24["whit-monday"], "2024-05-20");
  assert.equal(f25["easter-monday"], "2025-04-21"); assert.equal(f25.ascension, "2025-05-29"); assert.equal(f25["whit-monday"], "2025-06-09");
  assert.equal(f26["easter-monday"], "2026-04-06"); assert.equal(f26.ascension, "2026-05-14"); assert.equal(f26["whit-monday"], "2026-05-25");
  assert.equal(iso("FR", 2025).length, 11);
  assert.deepEqual(iso("FR", 2025), [...iso("FR", 2025)].sort());
});

test("pays : Vendredi saint, Pâques, Fête-Dieu et fériés fixes", () => {
  assert.equal(byId("DE", 2025)["good-friday"], "2025-04-18");
  assert.equal(byId("DE", 2025)["unity-day"], "2025-10-03");
  assert.equal(byId("CH", 2025)["good-friday"], "2025-04-18");
  assert.equal(byId("CH", 2025)["national-day"], "2025-08-01");
  assert.equal(byId("ES", 2025)["good-friday"], "2025-04-18");
  assert.equal(byId("IT", 2024)["easter-monday"], "2024-04-01");
  assert.equal(byId("IT", 2024).liberation, "2024-04-25");
  assert.equal(byId("PT", 2025)["corpus-christi"], "2025-06-19");
  assert.equal(byId("PT", 2025).easter, "2025-04-20");
  assert.equal(byId("BE", 2025)["national-day"], "2025-07-21");
  assert.equal(byId("LU", 2025)["europe-day"], "2025-05-09");
  assert.equal(byId("LU", 2025)["national-day"], "2025-06-23");
});

test("Québec : patriotes (lundi avant le 25 mai) et fête du Canada reportée si dimanche", () => {
  assert.equal(byId("CA-QC", 2026)["patriots-day"], "2026-05-18"); // 25 mai 2026 = lundi → lundi précédent
  assert.equal(byId("CA-QC", 2025)["patriots-day"], "2025-05-19");
  assert.equal(byId("CA-QC", 2024)["patriots-day"], "2024-05-20");
  assert.equal(byId("CA-QC", 2025)["canada-day"], "2025-07-01");
  assert.equal(new Date("2029-07-01T12:00:00Z").getUTCDay(), 0);
  assert.equal(byId("CA-QC", 2029)["canada-day"], "2029-07-02");
  assert.equal(byId("CA-QC", 2025)["labour-day"], "2025-09-01");
  assert.equal(byId("CA-QC", 2025)["thanksgiving-ca"], "2025-10-13");
  assert.equal(byId("CA-QC", 2025)["fete-nationale-qc"], "2025-06-24");
});

test("Royaume-Uni et États-Unis : jours flottants et reports", () => {
  const gb = byId("GB", 2026);
  assert.equal(gb["early-may"], "2026-05-04"); assert.equal(gb["spring-bank"], "2026-05-25"); assert.equal(gb["summer-bank"], "2026-08-31");
  assert.equal(gb.christmas, "2026-12-25"); assert.equal(gb["boxing-day"], "2026-12-28"); // 26 déc. 2026 = samedi
  assert.equal(byId("GB", 2027).christmas, "2027-12-27"); assert.equal(byId("GB", 2027)["boxing-day"], "2027-12-28"); // 25 samedi, 26 dimanche
  assert.equal(byId("GB", 2022)["new-year"], "2022-01-03"); // 1er janv. 2022 samedi
  const us = byId("US", 2026);
  assert.equal(us.mlk, "2026-01-19"); assert.equal(us.presidents, "2026-02-16"); assert.equal(us.memorial, "2026-05-25");
  assert.equal(us.independence, "2026-07-03"); // 4 juillet 2026 samedi → vendredi observé
  assert.equal(us["labor-day"], "2026-09-07"); assert.equal(us.columbus, "2026-10-12"); assert.equal(us.thanksgiving, "2026-11-26");
  assert.ok(!byId("US", 2020).juneteenth); assert.equal(byId("US", 2022).juneteenth, "2022-06-20"); // 19 juin 2022 dimanche
  assert.ok(iso("US", 2021).includes("2021-12-31"), "1er janv. 2022 (samedi) observé le 31 déc. 2021");
});

test("pays disponibles : liste minimale et pays inconnu rejeté", () => {
  const codes = H.countries().map((c) => c.code);
  for (const c of ["FR", "BE", "CH", "CA-QC", "DE", "ES", "IT", "LU", "PT", "GB", "US"]) assert.ok(codes.includes(c), c);
  assert.deepEqual(H.holidaysFor("XX", 2025), []);
  assert.equal(H.validCountry("__proto__"), false);
});

test("fermeture récurrente : chevauchement d'année (24 déc → 2 janv.)", () => {
  const c = { start_month: 12, start_day: 24, end_month: 1, end_day: 2 };
  for (const [m, d] of [[12, 24], [12, 31], [1, 1], [1, 2]]) assert.ok(inPeriod(c, m, d), `${d}/${m}`);
  for (const [m, d] of [[12, 23], [1, 3], [6, 15], [2, 1]]) assert.ok(!inPeriod(c, m, d), `${d}/${m}`);
  const same = { start_month: 8, start_day: 1, end_month: 8, end_day: 15 };
  assert.ok(inPeriod(same, 8, 10) && !inPeriod(same, 8, 16) && !inPeriod(same, 7, 31));
});

/* ---------- bout en bout ---------- */
let t, S, svc, ctx;
const post = (u, b) => t.api("POST", u, b, S), put = (u, b) => t.api("PUT", u, b, S), patch = (u, b) => t.api("PATCH", u, b, S), get = (u) => t.api("GET", u, undefined, S);
/** Prochaine occurrence (année) du jour m/d, au moins 3 jours d'ici. */
function nextOcc(m, d) { const p = U.localParts(Date.now() + 3 * 864e5, "Europe/Paris"); let y = p.y; if (m * 100 + d < p.m * 100 + p.d) y++; return { y, m, d }; }
const slotsOn = (day) => t.app.slots.getSlots(t.app.db.prepare("SELECT * FROM services WHERE id=?").get(svc.id), U.dateStr(day), 1);
const book = (day, h, name, email) => t.app.bookings.create(ctx, { serviceId: svc.id, start: U.zonedToUtc(day.y, day.m, day.d, h, 0, "Europe/Paris"), name, email }, { force: true, notify: false }).booking;
const outbox = (kind) => t.app.db.prepare("SELECT * FROM outbox WHERE kind=?").all(kind);

test.before(async () => {
  t = await boot(); S = await t.session();
  ctx = { actorType: "user", actorId: 1, label: "test" };
  await post("/api/admin/resources", { name: "Agenda", availability: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "09:00", end: "17:00" })) });
  const r = await post("/api/admin/services", { name: "Séance", duration_min: 60, max_days_ahead: 730, min_notice_min: 0 });
  assert.equal(r.status, 201, r.text); svc = r.json;
});
test.after(async () => { await t.stop(); });

test("jour férié : créneaux absents, réactivable, rendez-vous existants intacts", async () => {
  const xmas = nextOcc(12, 25);
  assert.ok(slotsOn(xmas).length > 0, "ouvert sans pays");
  const b = book(xmas, 10, "Alice", "alice@example.org");
  let r = await put("/api/admin/closures/holidays", { country: "FR" });
  assert.equal(r.status, 200, r.text);
  assert.equal(slotsOn(xmas).length, 0, "Noël fermé");
  assert.ok(r.json.conflicts.some((x) => x.ref === b.ref && x.closure === "Noël"), "conflit listé");
  assert.equal(r.json.conflicts.find((x) => x.ref === b.ref).name, "Alice");
  assert.equal(t.app.db.prepare("SELECT status FROM bookings WHERE id=?").get(b.id).status, "confirmed", "jamais annulé");
  assert.equal(outbox("closure").length, 0, "pas de courriel par défaut");
  // l'API publique ne propose rien non plus
  const pub = await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${U.dateStr(xmas)}&days=1`);
  assert.deepEqual(pub.json.slots, []);
  // réactivation : on garde Noël ouvert
  r = await put("/api/admin/closures/holidays", { reopened: ["christmas"] });
  assert.ok(slotsOn(xmas).length > 0, "Noël rouvert");
  assert.equal(r.json.conflicts.length, 0);
  r = await put("/api/admin/closures/holidays", { reopened: [] });
  assert.equal(slotsOn(xmas).length, 0);
  assert.ok(r.json.conflicts.length >= 1, "re-fermer liste à nouveau le conflit");
});

test("pays invalide ou férié inconnu refusés", async () => {
  assert.equal((await put("/api/admin/closures/holidays", { country: "ZZ" })).status, 400);
  assert.equal((await put("/api/admin/closures/holidays", { reopened: ["<x>"] })).status, 400);
  assert.equal((await t.api("GET", "/api/admin/closures")).status, 401);
  const g = await get("/api/admin/closures?country=US&year=2026");
  assert.equal(g.json.country, "US"); assert.equal(t.app.settings.get("holiday_country"), "FR", "l'aperçu ne modifie pas la configuration");
  assert.ok(g.json.holidays.some((h) => h.id === "thanksgiving" && h.date === "2026-11-26"));
});

test("fermeture annuelle 24 déc → 2 janv. : créneaux absents des deux côtés du nouvel an", async () => {
  await put("/api/admin/closures/holidays", { country: "", reopened: [] });
  const dec = nextOcc(12, 24), y = dec.y;
  let r = await post("/api/admin/closures/annual", { label: "Congés de fin d'année", start_day: 24, start_month: 12, end_day: 2, end_month: 1 });
  assert.equal(r.status, 201, r.text);
  for (const day of [{ y, m: 12, d: 24 }, { y, m: 12, d: 31 }, { y: y + 1, m: 1, d: 1 }, { y: y + 1, m: 1, d: 2 }]) assert.equal(slotsOn(day).length, 0, U.dateStr(day));
  for (const day of [{ y, m: 12, d: 23 }, { y: y + 1, m: 1, d: 3 }]) assert.ok(slotsOn(day).length > 0, U.dateStr(day));
  // désactivation puis réactivation
  r = await patch("/api/admin/closures/annual/" + r.json.id, { active: false });
  assert.equal(r.status, 200); assert.ok(slotsOn({ y, m: 12, d: 31 }).length > 0);
  r = await patch("/api/admin/closures/annual/" + r.json.annual[0].id, { active: true });
  assert.equal(slotsOn({ y, m: 12, d: 31 }).length, 0);
  // plusieurs fermetures, validation
  assert.equal((await post("/api/admin/closures/annual", { label: "x", start_day: 1, start_month: 8, end_day: 15, end_month: 8 })).status, 400, "libellé trop court");
  assert.equal((await post("/api/admin/closures/annual", { label: "Été", start_day: 31, start_month: 4, end_day: 15, end_month: 8 })).status, 400, "31 avril");
  assert.equal((await post("/api/admin/closures/annual", { label: "Été", start_day: 1, start_month: 8, end_day: 15, end_month: 8 })).status, 201);
  assert.equal((await get("/api/admin/closures")).json.annual.length, 2);
});

test("conflits listés avec courriel optionnel, sans annulation", async () => {
  const day = { y: nextOcc(3, 10).y + 1, m: 3, d: 10 };
  const b1 = book(day, 9, "Bob", "bob@example.org"), b2 = book(day, 14, "Carla", "carla@example.org");
  let r = await post("/api/admin/closures/annual", { label: "Inventaire", start_day: 10, start_month: 3, end_day: 11, end_month: 3 });
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.conflicts.map((x) => x.ref).sort(), [b1.ref, b2.ref].sort());
  assert.equal(r.json.conflict_count, 2); assert.equal(r.json.notified, 0);
  assert.equal(outbox("closure").length, 0);
  const id = r.json.id;
  // désactive puis réactive avec notification
  await patch("/api/admin/closures/annual/" + id, { active: false });
  r = await patch("/api/admin/closures/annual/" + id, { active: true, notify: true });
  assert.equal(r.json.notified, 2);
  const mails = outbox("closure");
  assert.deepEqual(mails.map((m) => m.to_addr).sort(), ["bob@example.org", "carla@example.org"]);
  assert.match(mails[0].body, /Inventaire/); assert.match(mails[0].body, /contacter/);
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM bookings WHERE status='confirmed' AND id IN (?,?)").get(b1.id, b2.id).c, 2, "rien annulé");
  assert.equal((await t.api("DELETE", "/api/admin/closures/annual/" + id, undefined, S)).status, 200);
  assert.equal(slotsOn(day).length > 0, true);
});

test("indisponibilité : conflits listés (et non plus seulement comptés)", async () => {
  const day = { y: nextOcc(5, 20).y + 1, m: 5, d: 20 };
  const b = book(day, 11, "Dan", "dan@example.org");
  const s = U.zonedToUtc(day.y, day.m, day.d, 0, 0, "Europe/Paris"), e = U.zonedToUtc(day.y, day.m, day.d, 23, 59, "Europe/Paris");
  let r = await post("/api/admin/exceptions", { start: s, end: e, reason: "Formation" });
  assert.equal(r.status, 201);
  assert.equal(r.json.conflict_count, 1);
  assert.equal(r.json.conflicts[0].ref, b.ref); assert.equal(r.json.conflicts[0].email, "dan@example.org"); assert.equal(r.json.conflicts[0].service, "Séance");
  assert.equal(outbox("closure").filter((m) => m.to_addr === "dan@example.org").length, 0);
  r = await post("/api/admin/exceptions", { start: s, end: e, reason: "Formation", notify: true });
  assert.equal(r.json.notified, 1);
  const m = outbox("closure").find((x) => x.to_addr === "dan@example.org");
  assert.match(m.body, /Formation/);
  // autre agenda : aucun conflit
  const res2 = (await post("/api/admin/resources", { name: "Autre", availability: [] })).json;
  r = await post("/api/admin/exceptions", { start: s, end: e, resource_id: res2.id });
  assert.equal(r.json.conflict_count, 0);
});
