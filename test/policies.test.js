"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./helper");
const U = require("../src/util");
const P = require("../src/policies");

let t, S, A, B;
const H = 3600000;
const post = (u, b) => t.api("POST", u, b, S), patch = (u, b) => t.api("PATCH", u, b, S);
const ctx = { actorType: "user", actorId: 1, label: "test" };
const svcRow = (id) => t.app.db.prepare("SELECT * FROM services WHERE id=?").get(id);
/** Réservation forcée à `ms` d'ici, pour un service. */
const bookIn = (svc, ms, email) => t.app.bookings.create(ctx, { serviceId: svc.id, start: Math.floor((Date.now() + ms) / 60000) * 60000, name: "Client", email }, { force: true, notify: false }).booking;
const stripped = (e) => ({ status: e.status, msg: e.message });

test.before(async () => {
  t = await boot(); S = await t.session();
  // plusieurs agendas ouverts en continu : les réservations forcées du test ne se gênent pas entre elles
  for (let i = 1; i <= 8; i++) await post("/api/admin/resources", { name: "Agenda " + i, availability: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "24:00" })) });
  await t.api("PUT", "/api/admin/settings", { cancel_limit_hours: 24, reminders: [24, 2] }, S);
  A = (await post("/api/admin/services", { name: "Standard", duration_min: 30, min_notice_min: 0 })).json;           // hérite des réglages globaux
  B = (await post("/api/admin/services", { name: "Souple", duration_min: 30, min_notice_min: 0, cancel_limit_hours: 2, reminder_hours: [3], min_notice_hours: 12 })).json;
});
test.after(async () => { await t.stop(); });

test("validation des paramètres par service", async () => {
  for (const bad of [{ cancel_limit_hours: -1 }, { cancel_limit_hours: 1.5 }, { cancel_limit_hours: 721 }, { cancel_limit_hours: "x" }, { min_notice_hours: -3 }, { reminder_hours: [0] }, { reminder_hours: [1, 2, 3, 4, 5] }, { reminder_hours: ["a"] }, { reminder_hours: [721] }]) {
    const r = await patch("/api/admin/services/" + A.id, bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  let r = await patch("/api/admin/services/" + A.id, { cancel_limit_hours: 6, reminder_hours: "48, 4, 48", min_notice_hours: 0 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.cancel_limit_hours, 6); assert.deepEqual(r.json.reminder_hours, [48, 4]); assert.equal(r.json.min_notice_hours, 0);
  // vide = retour au réglage global
  r = await patch("/api/admin/services/" + A.id, { cancel_limit_hours: "", reminder_hours: [], min_notice_hours: null });
  assert.equal(r.json.cancel_limit_hours, null); assert.equal(r.json.reminder_hours, null); assert.equal(r.json.min_notice_hours, null);
  assert.equal(svcRow(A.id).reminder_hours, null);
});

test("fonctions de politique : repli sur le global quand vide", () => {
  const settings = { get: (k) => ({ cancel_limit_hours: 24, reminders: [24, 2] })[k] };
  assert.equal(P.cancelLimitHours({ cancel_limit_hours: null }, settings), 24);
  assert.equal(P.cancelLimitHours({ cancel_limit_hours: 0 }, settings), 0, "0 explicite = aucune limite");
  assert.equal(P.cancelLimitHours({ cancel_limit_hours: 5 }, settings), 5);
  assert.deepEqual(P.reminderHours({ reminder_hours: null }, settings), [24, 2]);
  assert.deepEqual(P.reminderHours({ reminder_hours: "[6,1]" }, settings), [6, 1]);
  assert.equal(P.noticeMin({ min_notice_hours: null, min_notice_min: 120 }), 120);
  assert.equal(P.noticeMin({ min_notice_hours: 3, min_notice_min: 120 }), 180);
  assert.equal(P.noticeMin({ min_notice_hours: 0, min_notice_min: 120 }), 0);
});

test("annulation client : délai du service, sinon global", () => {
  // A : global 24 h ; rendez-vous dans 10 h → refusé
  const a = bookIn(A, 10 * H, "a@example.org");
  assert.throws(() => t.app.bookings.cancel(ctx, a.id, "", { byClient: true, notify: false }), (e) => e.status === 403 && /24 h/.test(e.message));
  // B : 2 h → rendez-vous dans 10 h accepté, dans 1 h refusé
  const b = bookIn(B, 10 * H, "b@example.org");
  assert.equal(t.app.bookings.cancel(ctx, b.id, "", { byClient: true, notify: false }).status, "cancelled");
  const b2 = bookIn(B, 1 * H, "b2@example.org");
  assert.throws(() => t.app.bookings.cancel(ctx, b2.id, "", { byClient: true, notify: false }), (e) => e.status === 403 && /2 h/.test(e.message));
  // le personnel n'est pas soumis au délai
  assert.equal(t.app.bookings.cancel(ctx, b2.id, "", { notify: false }).status, "cancelled");
  // 0 explicite : toujours possible malgré le global 24 h
  const z = svcRow(B.id); t.app.db.prepare("UPDATE services SET cancel_limit_hours=0 WHERE id=?").run(z.id);
  const b3 = bookIn(B, 1 * H, "b3@example.org");
  assert.equal(t.app.bookings.cancel(ctx, b3.id, "", { byClient: true, notify: false }).status, "cancelled");
  t.app.db.prepare("UPDATE services SET cancel_limit_hours=2 WHERE id=?").run(z.id);
});

test("report client : même délai que l'annulation, par service", () => {
  const a = bookIn(A, 10 * H, "ma@example.org");
  assert.throws(() => t.app.bookings.move(ctx, a.id, Date.now() + 100 * H, { byClient: true, notify: false }), (e) => e.status === 403);
  const b = bookIn(B, 10 * H, "mb@example.org");
  const target = Math.ceil((Date.now() + 100 * H) / 1800000) * 1800000;
  const moved = t.app.bookings.move(ctx, b.id, target, { byClient: true, notify: false, force: true });
  assert.equal(moved.start, target);
});

test("API publique : délai réel affiché (service ou global)", async () => {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const sa = cfg.services.find((s) => s.slug === A.slug), sb = cfg.services.find((s) => s.slug === B.slug);
  assert.equal(sa.cancel_limit_hours, 24); assert.equal(sb.cancel_limit_hours, 2);
  assert.equal(sb.notice_hours, 12);
  const bk = bookIn(B, 5 * H, "pub@example.org");
  const raw = t.app.db.prepare("SELECT * FROM bookings WHERE id=?").get(bk.id);
  const tok = "x".repeat(30); t.app.db.prepare("UPDATE bookings SET token_hash=? WHERE id=?").run(U.sha256(tok), raw.id);
  const v = (await t.api("GET", "/api/public/bookings/" + tok)).json.booking;
  assert.equal(v.cancel_limit_hours, 2); assert.equal(v.can_modify, true);
  const ra = bookIn(A, 5 * H, "pubA@example.org");
  t.app.db.prepare("UPDATE bookings SET token_hash=? WHERE id=?").run(U.sha256("y".repeat(30)), ra.id);
  const va = (await t.api("GET", "/api/public/bookings/" + "y".repeat(30))).json.booking;
  assert.equal(va.cancel_limit_hours, 24); assert.equal(va.can_modify, false);
});

test("créneaux : prévenance minimale par service", () => {
  const now = Date.now();
  const day = U.dateStr(U.localParts(now, "Europe/Paris"));
  const slotsA = t.app.slots.getSlots(svcRow(A.id), day, 2, { now }), slotsB = t.app.slots.getSlots(svcRow(B.id), day, 2, { now });
  assert.ok(slotsA.length > 0 && slotsB.length > 0);
  assert.ok(slotsB[0].start >= now + 12 * H, "B : rien à moins de 12 h");
  assert.ok(slotsA[0].start < now + 12 * H, "A : prévenance historique (0 min)");
  // refus de réservation : un créneau à 6 h n'est pas réservable pour B (hors force)
  const soon = slotsA.find((s) => s.start > now + 3 * H && s.start < now + 6 * H);
  assert.ok(soon);
  assert.equal(t.app.slots.check(svcRow(B.id), soon.start, {}), null);
  assert.throws(() => t.app.bookings.create(ctx, { serviceId: B.id, start: soon.start, name: "Zoé", email: "zoe@example.org" }, { notify: false }), (e) => e.status === 409);
  assert.ok(t.app.slots.check(svcRow(A.id), soon.start, {}));
});

test("rappels : délais du service, sinon réglage global", () => {
  const db = t.app.db;
  db.prepare("DELETE FROM outbox").run(); db.prepare("DELETE FROM reminders_sent").run();
  db.prepare("UPDATE bookings SET status='cancelled'").run();
  const a20 = bookIn(A, 20 * H, "ra20@example.org");        // global 24 h : doit recevoir un rappel
  const b20 = bookIn(B, 20 * H, "rb20@example.org");        // B = [3] : rien à 20 h
  const b2 = bookIn(B, 2.5 * H, "rb2@example.org");         // B = [3] : rappel
  const a2 = bookIn(A, 1.5 * H, "ra2@example.org");         // global [24, 2] : seul le rappel de 2 h
  db.prepare("UPDATE bookings SET created_at=?, updated_at=?").run(Date.now() - 48 * H, Date.now() - 48 * H); // toutes réservées il y a 2 jours
  t.app.mail.reminders();
  const to = db.prepare("SELECT to_addr FROM outbox WHERE kind='reminder' ORDER BY to_addr").all().map((r) => r.to_addr);
  assert.deepEqual(to, ["ra20@example.org", "ra2@example.org", "rb2@example.org"].sort());
  const hrs = (id) => db.prepare("SELECT hours FROM reminders_sent WHERE booking_id=? ORDER BY hours").all(id).map((r) => r.hours);
  assert.deepEqual(hrs(b2.id), [3]); assert.deepEqual(hrs(b20.id), []); assert.deepEqual(hrs(a20.id), [24]); assert.deepEqual(hrs(a2.id), [2, 24]);
  // idempotent
  t.app.mail.reminders();
  assert.equal(db.prepare("SELECT COUNT(*) c FROM outbox WHERE kind='reminder'").get().c, 3);
});

test("migration : colonnes ajoutées, valeurs vides par défaut", () => {
  const cols = t.app.db.prepare("PRAGMA table_info(services)").all().map((c) => c.name);
  for (const c of ["cancel_limit_hours", "reminder_hours", "min_notice_hours"]) assert.ok(cols.includes(c), c);
  const std = svcRow((t.app.db.prepare("SELECT id FROM services WHERE slug LIKE 'standard%'").get()).id);
  assert.equal(std.cancel_limit_hours, null);
});
