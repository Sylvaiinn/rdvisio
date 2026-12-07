"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

let t, S, monday, svc, solo, res;
const post = (url, body) => t.api("POST", url, body, S);
const patch = (url, body) => t.api("PATCH", url, body, S);
const slotsOf = async (slug, q = "") => (await t.api("GET", `/api/public/services/${slug}/slots?from=${monday}&days=1${q}`)).json.slots;
const hhmm = (s) => { const p = U.localParts(s.start, "Europe/Paris"); return `${U.pad(p.h)}:${U.pad(p.mi)}`; };
async function publicBook(slug, start, extra = {}) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  return t.api("POST", "/api/public/bookings", { slug, start, name: "Client Test", email: `c${Math.random().toString(36).slice(2, 8)}@example.org`, ticket: cfg.ticket, ...extra });
}
const ctx = { actorType: "system" };

test.before(async () => {
  t = await boot({ WEBHOOKS_ENABLED: "true" });
  S = await t.session();
  monday = nextWeekday(1);
  res = (await post("/api/admin/resources", { name: "Salle", availability: [{ weekday: 1, start: "09:00", end: "18:00" }] })).json;
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100 }, S);
  svc = (await post("/api/admin/services", { name: "Atelier", duration_min: 60, capacity: 4, max_seats: 3, price_cents: 2000, step_min: 60 })).json;
  solo = (await post("/api/admin/services", { name: "Consultation", duration_min: 60, price_cents: 1000 })).json;
});
test.after(async () => { await t.stop(); });

test("défaut : max_seats = 1, comportement inchangé (une place, seats refusé au-delà)", async () => {
  assert.equal(solo.max_seats, 1);
  let r = await publicBook(solo.slug, (await slotsOf(solo.slug))[0].start);
  assert.equal(r.status, 201);
  assert.equal(r.json.booking.seats, 1);
  r = await publicBook(solo.slug, (await slotsOf(solo.slug))[0].start, { seats: 2 });
  assert.equal(r.status, 400);
});

test("max_seats ne peut pas dépasser la capacité", async () => {
  let r = await post("/api/admin/services", { name: "Trop", duration_min: 30, capacity: 2, max_seats: 3 });
  assert.equal(r.status, 400);
  r = await patch("/api/admin/services/" + svc.id, { max_seats: 9 });
  assert.equal(r.status, 400);
});

test("places restantes, prix total, plafond par réservation", async () => {
  const first = (await slotsOf(svc.slug))[0];
  assert.equal(first.spots, 4);
  let r = await publicBook(svc.slug, first.start, { seats: 4 });
  assert.equal(r.status, 400); // > max_seats
  r = await publicBook(svc.slug, first.start, { seats: 0 });
  assert.equal(r.status, 400);
  r = await publicBook(svc.slug, first.start, { seats: 3 });
  assert.equal(r.status, 201);
  assert.equal(r.json.booking.seats, 3);
  assert.equal(r.json.booking.total_cents, 6000);
  assert.equal(r.json.booking.service.price_cents, 2000);
  const s2 = (await slotsOf(svc.slug)).find((x) => x.start === first.start);
  assert.equal(s2.spots, 1);
  // 2 places demandées alors qu'il n'en reste qu'une : refus
  r = await publicBook(svc.slug, first.start, { seats: 2 });
  assert.equal(r.status, 409);
  // le filtre ?seats= masque les créneaux trop justes
  assert.ok(!(await slotsOf(svc.slug, "&seats=2")).some((x) => x.start === first.start));
  assert.ok((await slotsOf(svc.slug, "&seats=1")).some((x) => x.start === first.start));
  r = await publicBook(svc.slug, first.start, { seats: 1 });
  assert.equal(r.status, 201);
  assert.ok(!(await slotsOf(svc.slug)).some((x) => x.start === first.start), "créneau complet");
});

test("seats dans courriel, ICS, webhook, admin et API", async () => {
  const hook = t.app.db.prepare("INSERT INTO webhooks(url,secret,events,created_at) VALUES('https://example.org/h','s','*',?)").run(Date.now());
  assert.ok(hook);
  const slot = (await slotsOf(svc.slug))[0];
  const r = await post("/api/admin/bookings", { serviceId: svc.id, start: slot.start, name: "Admin Client", email: "adm@example.org", seats: 2 });
  assert.equal(r.status, 201);
  const b = r.json.booking;
  assert.equal(b.seats, 2); assert.equal(b.total_cents, 4000);
  const mail = t.app.db.prepare("SELECT * FROM outbox WHERE to_addr='adm@example.org'").get();
  assert.match(mail.body, /Places : 2/);
  assert.match(mail.body, /Total : /);
  assert.match(mail.ics, /Places : 2/);
  const ev = t.app.db.prepare("SELECT payload FROM webhook_deliveries WHERE event='booking.created' ORDER BY id DESC").get();
  assert.equal(JSON.parse(ev.payload).data.booking.seats, 2);
  const g = await t.api("GET", "/api/admin/bookings/" + b.id, undefined, S);
  assert.equal(g.json.seats, 2);
  const csv = await t.api("GET", "/api/admin/bookings/export", undefined, S);
  assert.match(csv.text, /places/);
  // public : page de gestion + ICS
  const tok = new URL(r.json.manage_url).pathname.split("/").pop();
  const pg = await t.api("GET", "/api/public/bookings/" + tok);
  assert.equal(pg.json.booking.seats, 2);
  // sans places multiples, courriel inchangé
  const solo1 = t.app.db.prepare("SELECT body FROM outbox WHERE body LIKE '%Consultation%' AND kind='confirmation'").get();
  assert.ok(!/Places :/.test(solo1.body));
});

test("report : conserve les places et refuse un créneau trop juste", async () => {
  const sl = await slotsOf(svc.slug);
  const empty = sl.filter((x) => x.spots === 4), a = empty[0], other = empty[1];
  const bk = t.app.bookings.create(ctx, { serviceId: svc.id, start: other.start, name: "Mover", email: "mv@example.org", seats: 3 }, { notify: false }).booking;
  // créneau `a` : 2 places restantes après une réservation de 2
  t.app.bookings.create(ctx, { serviceId: svc.id, start: a.start, name: "Occupe", email: "oc@example.org", seats: 2 }, { notify: false });
  assert.throws(() => t.app.bookings.move(ctx, bk.id, a.start, { notify: false, force: true }), (e) => e.status === 409);
  const free = (await slotsOf(svc.slug)).find((x) => x.spots === 4 && x.start !== other.start);
  const mv = t.app.bookings.move(ctx, bk.id, free.start, { notify: false, force: true });
  assert.equal(mv.seats, 3);
});

test("course sur la dernière place : une seule réservation gagne", async () => {
  const slots = await slotsOf(svc.slug);
  const c = slots.find((x) => x.spots === 4);
  t.app.bookings.create(ctx, { serviceId: svc.id, start: c.start, name: "Pre", email: "pre@example.org", seats: 3 }, { notify: false });
  const results = await Promise.all(Array.from({ length: 8 }, () => publicBook(svc.slug, c.start, { seats: 1 })));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 7);
  const total = t.app.db.prepare("SELECT SUM(seats) n FROM bookings WHERE start_ts=? AND status='confirmed' AND service_id=?").get(c.start, svc.id).n;
  assert.equal(total, 4);
});

test("course sur des réservations multi-places concurrentes : jamais de surréservation", async () => {
  const c = (await slotsOf(svc.slug)).find((x) => x.spots === 4);
  const results = await Promise.all(Array.from({ length: 6 }, () => publicBook(svc.slug, c.start, { seats: 2 })));
  assert.equal(results.filter((r) => r.status === 201).length, 2);
  const total = t.app.db.prepare("SELECT SUM(seats) n FROM bookings WHERE start_ts=? AND status='confirmed' AND service_id=?").get(c.start, svc.id).n;
  assert.equal(total, 4);
});

test("annulation d'une réservation multi-places libère ses places", async () => {
  const c = (await slotsOf(svc.slug)).find((x) => x.spots === 4);
  const bk = t.app.bookings.create(ctx, { serviceId: svc.id, start: c.start, name: "Big", email: "big@example.org", seats: 3 }, { notify: false }).booking;
  assert.equal((await slotsOf(svc.slug)).find((x) => x.start === c.start).spots, 1);
  t.app.bookings.cancel(ctx, bk.id, "", { notify: false });
  assert.equal((await slotsOf(svc.slug)).find((x) => x.start === c.start).spots, 4);
});

test("MCP : seats accepté à la création, max_seats listé", async () => {
  const tk = await post("/api/admin/tokens", { name: "mcp", scopes: ["read", "write"] });
  assert.equal(tk.status, 201);
  const call = async (name, args) => { const r = await t.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { token: tk.json.token }); assert.equal(r.status, 200); return JSON.parse(r.json.result.content[0].text); };
  assert.ok((await call("list_services", {})).some((s) => s.max_seats === 3));
  const c = (await slotsOf(svc.slug)).find((x) => x.spots === 4);
  const b = await call("create_booking", { serviceId: svc.id, start: c.start, name: "Via MCP", email: "mcp@example.org", seats: 2 });
  assert.equal(b.seats, 2);
  const fs = await call("find_slots", { serviceId: svc.id, from: monday, days: 1, seats: 3 });
  assert.ok(!fs.slots.some((x) => x.start === c.start));
});
