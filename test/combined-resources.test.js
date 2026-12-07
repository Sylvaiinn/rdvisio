"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

let t, S, monday, alice, room, both, roomOnly, aliceOnly, either;
const post = (url, body) => t.api("POST", url, body, S);
const ctx = { actorType: "system" };
const hhmm = (s) => { const p = U.localParts(s.start, "Europe/Paris"); return `${U.pad(p.h)}:${U.pad(p.mi)}`; };
const slots = (svc, now) => t.app.slots.getSlots(svc, monday, 1, { now: now || Date.now() });
const times = (svc) => slots(svc).map(hhmm);
const row = (id) => t.app.db.prepare("SELECT * FROM services WHERE id=?").get(id);
const rids = (bid) => t.app.db.prepare("SELECT resource_id FROM booking_resources WHERE booking_id=? ORDER BY resource_id").all(bid).map((x) => x.resource_id);
const book = (svc, start, extra = {}) => t.app.bookings.create(ctx, { serviceId: svc.id, start, name: "Client", email: `x${Math.random().toString(36).slice(2, 8)}@example.org`, ...extra }, { notify: false }).booking;
async function publicBook(slug, start) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  return t.api("POST", "/api/public/bookings", { slug, start, name: "Client Test", email: `c${Math.random().toString(36).slice(2, 8)}@example.org`, ticket: cfg.ticket });
}

test.before(async () => {
  t = await boot();
  S = await t.session();
  monday = nextWeekday(1);
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100 }, S);
  alice = (await post("/api/admin/resources", { name: "Alice", kind: "person", availability: [{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "14:00", end: "17:00" }] })).json;
  room = (await post("/api/admin/resources", { name: "Salle", kind: "room", availability: [{ weekday: 1, start: "10:00", end: "17:00" }] })).json;
  const mk = async (name, ids, extra = {}) => (await post("/api/admin/services", { name, duration_min: 60, resource_ids: ids, ...extra })).json;
  both = await mk("Consultation en salle", [alice.id, room.id], { require_all_resources: true });
  roomOnly = await mk("Salle seule", [room.id]);
  aliceOnly = await mk("Alice seule", [alice.id]);
  either = await mk("Au choix", [alice.id, room.id]);
});
test.after(async () => { await t.stop(); });

test("options exposées : défaut non, priorité 0", async () => {
  assert.equal(both.require_all_resources, true);
  assert.equal(either.require_all_resources, false);
  assert.equal(alice.priority, 0);
});

test("créneaux = intersection des disponibilités des ressources exigées", async () => {
  assert.deepEqual(times(row(both.id)), ["10:00", "11:00", "14:00", "15:00", "16:00"]);
  // l'API publique renvoie la même chose
  const r = await t.api("GET", `/api/public/services/${both.slug}/slots?from=${monday}&days=1`);
  assert.deepEqual(r.json.slots.map(hhmm), ["10:00", "11:00", "14:00", "15:00", "16:00"]);
});

test("une réservation bloque toutes les ressources requises ; resource_id = principale", async () => {
  const s = slots(row(both.id)).find((x) => hhmm(x) === "10:00");
  const b = book(both, s.start);
  assert.equal(b.resource_id, alice.id);
  assert.deepEqual(b.resource_ids, [alice.id, room.id]);
  assert.deepEqual(rids(b.id), [alice.id, room.id]);
  assert.ok(!times(row(roomOnly.id)).includes("10:00"), "la salle est prise");
  assert.ok(!times(row(aliceOnly.id)).includes("10:00"), "Alice est prise");
  assert.ok(!times(row(both.id)).includes("10:00"));
  // 11:00 reste libre pour tous
  assert.ok(times(row(roomOnly.id)).includes("11:00"));
});

test("annulation libère toutes les ressources", async () => {
  const s = slots(row(both.id)).find((x) => hhmm(x) === "11:00");
  const b = book(both, s.start);
  assert.ok(!times(row(roomOnly.id)).includes("11:00") && !times(row(aliceOnly.id)).includes("11:00"));
  t.app.bookings.cancel(ctx, b.id, "", { notify: false });
  assert.ok(times(row(roomOnly.id)).includes("11:00"));
  assert.ok(times(row(aliceOnly.id)).includes("11:00"));
  assert.ok(times(row(both.id)).includes("11:00"));
});

test("report : les deux ressources suivent le nouveau créneau", async () => {
  const s = slots(row(both.id)).find((x) => hhmm(x) === "14:00");
  const b = book(both, s.start);
  const to = slots(row(both.id)).find((x) => hhmm(x) === "16:00");
  const mv = t.app.bookings.move(ctx, b.id, to.start, { notify: false });
  assert.deepEqual(mv.resource_ids, [alice.id, room.id]);
  assert.ok(times(row(roomOnly.id)).includes("14:00") && times(row(aliceOnly.id)).includes("14:00"), "14h libéré partout");
  assert.ok(!times(row(roomOnly.id)).includes("16:00") && !times(row(aliceOnly.id)).includes("16:00"), "16h pris partout");
  // via l'API admin aussi
  const r = await t.api("PATCH", "/api/admin/bookings/" + b.id, { start: s.start, notify: false }, S);
  assert.equal(r.status, 200);
  assert.ok(!times(row(roomOnly.id)).includes("14:00") && times(row(roomOnly.id)).includes("16:00"));
  t.app.bookings.cancel(ctx, b.id, "", { notify: false });
});

test("une ressource déjà occupée par un autre service empêche la réservation combinée", async () => {
  const s = slots(row(both.id)).find((x) => hhmm(x) === "15:00");
  const r = book(roomOnly, s.start);
  assert.ok(!times(row(both.id)).includes("15:00"));
  assert.throws(() => book(both, s.start), (e) => e.status === 409);
  t.app.bookings.cancel(ctx, r.id, "", { notify: false });
  assert.ok(times(row(both.id)).includes("15:00"));
});

test("exception sur une seule ressource : le créneau combiné disparaît", async () => {
  const s = slots(row(both.id)).find((x) => hhmm(x) === "16:00");
  const e = await post("/api/admin/exceptions", { start: s.start, end: s.end, resource_id: room.id, reason: "Salle fermée" });
  assert.equal(e.status, 201);
  assert.ok(!times(row(both.id)).includes("16:00"));
  assert.ok(times(row(aliceOnly.id)).includes("16:00"));
  await t.api("DELETE", "/api/admin/exceptions/" + e.json.id, undefined, S);
});

test("une ressource liée inactive rend le service combiné indisponible", async () => {
  await t.api("PATCH", "/api/admin/resources/" + alice.id, { active: false }, S);
  assert.deepEqual(times(row(both.id)), []);
  await t.api("PATCH", "/api/admin/resources/" + alice.id, { active: true }, S);
  assert.ok(times(row(both.id)).length > 0);
});

test("suppression d'une ressource secondaire refusée tant qu'une réservation à venir l'utilise", async () => {
  const s = slots(row(both.id)).find((x) => hhmm(x) === "15:00");
  const b = book(both, s.start);
  const r = await t.api("DELETE", "/api/admin/resources/" + room.id, undefined, S);
  assert.equal(r.status, 409);
  t.app.bookings.cancel(ctx, b.id, "", { notify: false });
});

test("par défaut (case décochée) : une seule ressource, selon la priorité", async () => {
  t.app.db.exec("UPDATE bookings SET status='cancelled'");
  const ev = row(either.id);
  // ordre actuel : position puis id → Alice (créée en premier) à 10:00
  const s10 = slots(ev).find((x) => hhmm(x) === "10:00");
  assert.equal(s10.resource_id, alice.id);
  const b1 = book(either, s10.start);
  assert.deepEqual(rids(b1.id), [b1.resource_id]);
  assert.equal(b1.resource_id, alice.id);
  // 2e réservation au même créneau : l'autre ressource, la 3e est refusée
  const b2 = book(either, s10.start);
  assert.equal(b2.resource_id, room.id);
  assert.throws(() => book(either, s10.start), (e) => e.status === 409);
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false }); t.app.bookings.cancel(ctx, b2.id, "", { notify: false });
  // priorité : la salle passe devant (priorité 0 < 5)
  let r = await t.api("PATCH", "/api/admin/resources/" + alice.id, { priority: 5 }, S);
  assert.equal(r.status, 200); assert.equal(r.json.priority, 5);
  const s11 = slots(ev).find((x) => hhmm(x) === "11:00");
  assert.equal(s11.resource_id, room.id);
  assert.equal(book(either, s11.start).resource_id, room.id);
  r = await t.api("PATCH", "/api/admin/resources/" + alice.id, { priority: 0 }, S);
  t.app.db.exec("UPDATE bookings SET status='cancelled'");
});

test("réservation ancienne sans ligne de liaison : bloque toujours sa ressource (compatibilité)", async () => {
  const s = slots(row(roomOnly.id)).find((x) => hhmm(x) === "14:00");
  const n = Date.now();
  t.app.db.prepare("INSERT INTO bookings(ref,service_id,resource_id,start_ts,end_ts,block_start,block_end,status,name,email,token_hash,created_at,updated_at) VALUES('OLD00001',?,?,?,?,?,?,'confirmed','Ancien','old@example.org','h-old',?,?)")
    .run(roomOnly.id, room.id, s.start, s.end, s.start, s.end, n, n);
  assert.ok(!times(row(roomOnly.id)).includes("14:00"));
  assert.ok(!times(row(both.id)).includes("14:00"));
  t.app.db.exec("DELETE FROM bookings WHERE ref='OLD00001'");
});

test("concurrence croisée sur ressources partagées : pas d'interblocage, pas de double réservation", async () => {
  t.app.db.exec("UPDATE bookings SET status='cancelled'");
  const s = slots(row(both.id)).find((x) => hhmm(x) === "10:00");
  const reqs = [];
  for (let i = 0; i < 6; i++) for (const sv of [both, roomOnly, aliceOnly, either]) reqs.push(publicBook(sv.slug, s.start));
  const res = await Promise.all(reqs);
  assert.ok(res.every((r) => [201, 409].includes(r.status)), res.map((r) => r.status).join());
  // ressources : aucune n'est utilisée par deux réservations qui se chevauchent
  const rows = t.app.db.prepare("SELECT b.id, br.resource_id FROM bookings b JOIN booking_resources br ON br.booking_id=b.id WHERE b.status='confirmed' AND b.start_ts=?").all(s.start);
  const per = new Map();
  for (const x of rows) per.set(x.resource_id, (per.get(x.resource_id) || 0) + 1);
  for (const [, n] of per) assert.equal(n, 1);
  assert.ok(res.filter((r) => r.status === 201).length >= 1 && res.filter((r) => r.status === 201).length <= 2);
});
