"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

let t, S, service;
const DAY = 864e5;
test.before(async () => {
  t = await boot();
  S = await t.session("owner@example.org");
  let r = await t.api("POST", "/api/admin/resources", { name: "Cabinet", availability: [1, 2, 3, 4, 5].map((d) => ({ weekday: d, start: "09:00", end: "17:00" })) }, S);
  r = await t.api("POST", "/api/admin/services", { name: "Séance", duration_min: 30, price_cents: 4000, questions: [{ id: "q1", label: "Motif", type: "text" }] }, S);
  service = r.json;
});
test.after(async () => { await t.stop(); });

const db = () => t.app.db;
const put = (o) => t.api("PUT", "/api/admin/settings", o, S);
/** insère une réservation avec dates en base (ancienneté simulée) */
let seq = 0;
function insert({ email, status = "done", daysAgo = 100, ip = "203.0.113.9", name = "Camille Martin" }) {
  const end = Date.now() - daysAgo * DAY, start = end - 1800000;
  const token = U.rand(24), ref = "REF" + String(++seq).padStart(5, "0");
  const r = db().prepare(`INSERT INTO bookings(ref,service_id,resource_id,start_ts,end_ts,block_start,block_end,status,name,email,phone,notes,answers,token_hash,visio_url,source,created_at,updated_at,cancelled_at,ip)
    VALUES(?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(ref, service.id, start, end, start, end, status, name, email, "0600000000", "note perso", '{"q1":"secret"}', U.sha256(token), "", "public", start - DAY, start - DAY, status === "cancelled" ? end : null, ip);
  db().prepare("INSERT INTO outbox(to_addr,subject,body,kind,status,send_after,created_at) VALUES(?,?,?,?,?,?,?)").run(email, "Confirmation", `Bonjour ${name}\nRéférence : ${ref}\n`, "confirmation", "sent", start, Date.now() - 2 * DAY);
  return { id: Number(r.lastInsertRowid), ref, token };
}
const row = (id) => db().prepare("SELECT * FROM bookings WHERE id=?").get(id);
const count = (sql, ...p) => Number(db().prepare(sql).get(...p).c);
const wipe = () => { db().exec("DELETE FROM bookings; DELETE FROM waitlist; DELETE FROM outbox; DELETE FROM audit WHERE action LIKE 'rgpd.%'"); };

test("réglages : neutres par défaut, plage validée", async () => {
  const s = (await t.api("GET", "/api/admin/settings", undefined, S)).json.settings;
  assert.deepEqual([s.rgpd_purge_days, s.rgpd_anonymize, s.rgpd_ip_days, s.rgpd_waitlist_days, s.rgpd_self_erase], [0, false, 0, 0, false]);
  assert.equal((await put({ rgpd_purge_days: 10 })).status, 400);
  assert.equal((await put({ rgpd_purge_days: 4000 })).status, 400);
  assert.equal((await put({ rgpd_purge_days: 30 })).status, 200);
  assert.equal((await put({ rgpd_purge_days: 0 })).status, 200);
});

test("purge désactivée par défaut : rien n'est touché", () => {
  wipe();
  const a = insert({ email: "a@example.org", daysAgo: 4000 });
  assert.equal(t.app.rgpd.purge().total, 0);
  assert.ok(row(a.id));
});

test("purge par âge (suppression) : seuls les terminés/annulés assez anciens, courriels liés inclus, idempotent", async () => {
  wipe();
  await put({ rgpd_purge_days: 90, rgpd_anonymize: false });
  const old = insert({ email: "old@example.org", daysAgo: 120 });
  const oldCancelled = insert({ email: "old@example.org", status: "cancelled", daysAgo: 100 });
  const recent = insert({ email: "new@example.org", daysAgo: 30 });
  const futureConf = db().prepare("INSERT INTO bookings(ref,service_id,start_ts,end_ts,block_start,block_end,status,name,email,token_hash,created_at,updated_at) VALUES('FUT1',?,?,?,?,?,'confirmed','F','future@example.org','h1',1,1)").run(service.id, Date.now() + 5 * DAY, Date.now() + 5 * DAY + 1, Date.now() + 5 * DAY, Date.now() + 5 * DAY + 1);
  const r = t.app.rgpd.purge();
  assert.equal(r.bookings_deleted, 2);
  assert.equal(row(old.id), undefined); assert.equal(row(oldCancelled.id), undefined);
  assert.ok(row(recent.id)); assert.ok(row(Number(futureConf.lastInsertRowid)));
  assert.equal(count("SELECT COUNT(*) c FROM outbox WHERE to_addr='old@example.org'"), 0);
  assert.equal(count("SELECT COUNT(*) c FROM outbox WHERE to_addr='new@example.org'"), 1);
  const entry = db().prepare("SELECT * FROM audit WHERE action='rgpd.purge'").get();
  assert.ok(entry); assert.ok(!JSON.stringify(entry).includes("old@example.org"));
  assert.equal(JSON.parse(entry.detail).bookings_deleted, 2);
  assert.equal(t.app.rgpd.purge().total, 0); // idempotent
  assert.equal(count("SELECT COUNT(*) c FROM audit WHERE action='rgpd.purge'"), 1);
});

test("horloge simulée : la même base purge plus tard", async () => {
  wipe();
  await put({ rgpd_purge_days: 90 });
  const b = insert({ email: "c@example.org", daysAgo: 30 });
  assert.equal(t.app.rgpd.purge().total, 0);
  assert.equal(t.app.rgpd.purge(Date.now() + 70 * DAY).bookings_deleted, 1);
  assert.equal(row(b.id), undefined);
});

test("purge avec anonymisation : statistiques gardées, données et lien de gestion effacés", async () => {
  wipe();
  await put({ rgpd_purge_days: 90, rgpd_anonymize: true });
  const b = insert({ email: "anon@example.org", daysAgo: 200 });
  assert.equal((await t.api("GET", `/api/public/bookings/${b.token}`)).status, 200);
  const r = t.app.rgpd.purge();
  assert.equal(r.bookings_anonymized, 1);
  const x = row(b.id);
  assert.equal(x.status, "done"); assert.equal(x.service_id, service.id); assert.equal(x.ref, b.ref);
  assert.equal(x.email, ""); assert.equal(x.phone, ""); assert.equal(x.notes, ""); assert.equal(x.answers, "{}"); assert.equal(x.ip, null); assert.notEqual(x.name, "Camille Martin");
  assert.ok(x.anonymized_at);
  assert.equal((await t.api("GET", `/api/public/bookings/${b.token}`)).status, 404);
  assert.equal(count("SELECT COUNT(*) c FROM outbox"), 0);
  assert.equal(t.app.rgpd.purge().total, 0);
});

test("purge de l'IP et de la liste d'attente", async () => {
  wipe();
  await put({ rgpd_purge_days: 0, rgpd_anonymize: false, rgpd_ip_days: 30, rgpd_waitlist_days: 60 });
  const b = insert({ email: "ip@example.org", daysAgo: 45 }), c = insert({ email: "ip2@example.org", daysAgo: 5 });
  db().prepare("INSERT INTO waitlist(service_id,date,name,email,created_at) VALUES(?,?,?,?,?)").run(service.id, "2030-01-01", "W1", "w1@example.org", Date.now() - 100 * DAY);
  db().prepare("INSERT INTO waitlist(service_id,date,name,email,created_at) VALUES(?,?,?,?,?)").run(service.id, "2030-01-01", "W2", "w2@example.org", Date.now() - 10 * DAY);
  const r = t.app.rgpd.purge();
  assert.equal(r.ip_cleared, 1); assert.equal(r.waitlist_deleted, 1);
  assert.equal(row(b.id).ip, null); assert.ok(row(b.id).name); assert.ok(row(c.id).ip);
  assert.equal(count("SELECT COUNT(*) c FROM waitlist"), 1);
  await put({ rgpd_ip_days: 0, rgpd_waitlist_days: 0 });
});

test("export JSON : réservations, attente, courriels liés", async () => {
  wipe();
  const b = insert({ email: "Exp@Example.org", daysAgo: 10 });
  db().prepare("INSERT INTO waitlist(service_id,date,name,email,created_at) VALUES(?,?,?,?,?)").run(service.id, "2030-01-01", "W", "exp@example.org", Date.now());
  const r = await t.api("GET", "/api/admin/rgpd/export?email=exp@example.org", undefined, S);
  assert.equal(r.status, 200);
  assert.equal(r.json.bookings.length, 1); assert.equal(r.json.bookings[0].ref, b.ref); assert.equal(r.json.bookings[0].ip, "203.0.113.9");
  assert.equal(r.json.waitlist.length, 1); assert.equal(r.json.emails.length, 1);
  assert.match(r.headers.get("content-disposition"), /attachment/);
  const a = db().prepare("SELECT * FROM audit WHERE action='rgpd.exported'").get();
  assert.ok(!JSON.stringify(a).toLowerCase().includes("exp@example.org"));
  assert.equal((await t.api("GET", "/api/admin/rgpd/export?email=pasunemail", undefined, S)).status, 400);
  assert.equal((await t.api("GET", "/api/admin/rgpd/export?email=exp@example.org")).status, 401);
});

test("effacement admin : confirmation par e-mail, owner uniquement, audit sans données personnelles", async () => {
  wipe();
  await put({ rgpd_anonymize: false });
  const b = insert({ email: "del@example.org", daysAgo: 10 });
  db().prepare("INSERT INTO waitlist(service_id,date,name,email,created_at) VALUES(?,?,?,?,?)").run(service.id, "2030-01-01", "W", "del@example.org", Date.now());
  db().prepare("INSERT INTO audit(ts,actor_type,actor_label,action) VALUES(?,?,?,?)").run(Date.now(), "public", "del@example.org", "booking.created");
  // un membre admin (non owner)
  let r = await t.api("POST", "/api/admin/users", { email: "adm@example.org", name: "Admin", role: "admin", password: "Un-mot-de-passe-solide-42" }, S);
  assert.equal(r.status, 201);
  const A = await t.session("adm@example.org");
  r = await t.api("POST", "/api/admin/rgpd/erase", { email: "del@example.org", confirm_email: "del@example.org" }, A);
  assert.equal(r.status, 403);
  assert.ok(row(b.id));
  // confirmation manquante
  r = await t.api("POST", "/api/admin/rgpd/erase", { email: "del@example.org" }, { ...S });
  assert.equal(r.status, 400);
  r = await t.api("POST", "/api/admin/rgpd/erase", { email: "del@example.org", confirm_email: "autre@example.org" }, S);
  assert.equal(r.status, 400); assert.ok(row(b.id));
  r = await t.api("POST", "/api/admin/rgpd/erase", { email: "del@example.org", confirm_email: "DEL@example.org" }, S);
  assert.equal(r.status, 200); assert.equal(r.json.bookings, 1); assert.equal(r.json.waitlist, 1);
  assert.equal(row(b.id), undefined);
  assert.equal(count("SELECT COUNT(*) c FROM outbox"), 0);
  assert.equal(count("SELECT COUNT(*) c FROM audit WHERE lower(actor_label)='del@example.org'"), 0);
  const a = db().prepare("SELECT * FROM audit WHERE action='rgpd.erased'").get();
  assert.ok(!JSON.stringify(a).toLowerCase().includes("del@example.org")); assert.ok(!JSON.stringify(a).includes("Camille"));
  assert.equal(JSON.parse(a.detail).bookings, 1);
});

test("effacement avec anonymisation (réglage) et lien de gestion inopérant", async () => {
  wipe();
  await put({ rgpd_anonymize: true });
  const b = insert({ email: "keep@example.org", daysAgo: 10 });
  const r = await t.api("POST", "/api/admin/rgpd/erase", { email: "keep@example.org", confirm_email: "keep@example.org" }, S);
  assert.equal(r.json.mode, "anonymize");
  assert.ok(row(b.id).anonymized_at); assert.equal(row(b.id).email, "");
  assert.equal((await t.api("GET", `/api/public/bookings/${b.token}`)).status, 404);
  assert.equal((await t.api("POST", `/api/public/bookings/${b.token}/cancel`, {})).status, 404);
  await put({ rgpd_anonymize: false });
});

test("refus sur réservation future confirmée (admin)", async () => {
  wipe();
  const day = nextWeekday(2);
  const sl = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${day}&days=1`)).json.slots[0];
  const c = await t.api("POST", "/api/admin/bookings", { serviceId: service.id, start: sl.start, name: "Futur Client", email: "fut@example.org", notify: false }, S);
  assert.equal(c.status, 201);
  const r = await t.api("POST", "/api/admin/rgpd/erase", { email: "fut@example.org", confirm_email: "fut@example.org" }, S);
  assert.equal(r.status, 409); assert.match(r.json.error, /annulez/i);
  assert.equal(count("SELECT COUNT(*) c FROM bookings WHERE email='fut@example.org'"), 1);
  // après annulation : possible
  await t.api("POST", `/api/admin/bookings/${c.json.booking.id}/cancel`, { notify: false }, S);
  assert.equal((await t.api("POST", "/api/admin/rgpd/erase", { email: "fut@example.org", confirm_email: "fut@example.org" }, S)).status, 200);
});

test("suppression côté client : désactivée par défaut, refus si rendez-vous futur, puis succès", async () => {
  wipe();
  const past = insert({ email: "self@example.org", daysAgo: 20 });
  let r = await t.api("POST", `/api/public/bookings/${past.token}/erase`, { confirm: true });
  assert.equal(r.status, 403);
  assert.equal((await t.api("GET", `/api/public/bookings/${past.token}`)).json.self_erase, false);
  await put({ rgpd_self_erase: true, rgpd_anonymize: true });
  assert.equal((await t.api("GET", `/api/public/bookings/${past.token}`)).json.self_erase, true);
  // rendez-vous futur
  const day = nextWeekday(3);
  const sl = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${day}&days=1`)).json.slots[0];
  const f = await t.api("POST", "/api/admin/bookings", { serviceId: service.id, start: sl.start, name: "Self", email: "self@example.org", notify: false }, S);
  const code = t.app.rgpd.eraseToken("self@example.org"); // preuve de propriété (lien reçu par courriel)
  r = await t.api("POST", `/api/public/bookings/${past.token}/erase`, { confirm: true, code });
  assert.equal(r.status, 409); assert.match(r.json.error, /annulez/i);
  assert.equal(row(past.id).email, "self@example.org");
  r = await t.api("POST", `/api/public/bookings/${past.token}/erase`, {});
  assert.equal(r.status, 400);
  await t.api("POST", `/api/admin/bookings/${f.json.booking.id}/cancel`, { notify: false }, S);
  r = await t.api("POST", `/api/public/bookings/${past.token}/erase`, { confirm: true, code });
  assert.equal(r.status, 200); assert.equal(r.json.mode, "anonymize");
  assert.equal(count("SELECT COUNT(*) c FROM bookings WHERE email='self@example.org'"), 0);
  assert.equal((await t.api("GET", `/api/public/bookings/${past.token}`)).status, 404);
  const a = db().prepare("SELECT * FROM audit WHERE action='rgpd.erased'").get();
  assert.ok(!JSON.stringify(a).includes("self@example.org"));
  await put({ rgpd_self_erase: false, rgpd_anonymize: false });
});

test("limitation de débit sur les routes d'export", async () => {
  let last;
  for (let i = 0; i < 25; i++) last = await t.api("GET", "/api/admin/rgpd/person?email=x@example.org", undefined, S);
  assert.ok([200, 429].includes(last.status));
  for (let i = 0; i < 70; i++) last = await t.api("GET", "/api/admin/rgpd/person?email=x@example.org", undefined, S);
  assert.equal(last.status, 429);
});
