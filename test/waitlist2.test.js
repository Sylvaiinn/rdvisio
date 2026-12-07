"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

let t, S, monday, svc, res;
const H = 3600000;
const ctx = { actorType: "system" };
const post = (url, body) => t.api("POST", url, body, S);
const setting = (o) => t.api("PUT", "/api/admin/settings", o, S);
const pubSlots = async (q = "") => (await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${monday}&days=1${q}`)).json;
const hhmm = (s) => { const p = U.localParts(s.start, "Europe/Paris"); return `${U.pad(p.h)}:${U.pad(p.mi)}`; };
const wl = (id) => t.app.db.prepare("SELECT * FROM waitlist WHERE id=?").get(id);
const mails = (to) => t.app.db.prepare("SELECT * FROM outbox WHERE to_addr=? AND kind='waitlist' ORDER BY id").all(to);
const book = (start, email = `b${Math.random().toString(36).slice(2, 8)}@example.org`) => t.app.bookings.create(ctx, { serviceId: svc.id, start, name: "Client", email }, { notify: false }).booking;
async function join(name, email, extra = {}) {
  for (const ip of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) t.app.limiter.clear("wl:ip:" + ip);
  const cfg = (await t.api("GET", "/api/public/config")).json;
  return t.api("POST", "/api/public/waitlist", { slug: svc.slug, date: monday, name, email, ticket: cfg.ticket, ...extra });
}
async function publicBook(start, email, extra = {}) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  return t.api("POST", "/api/public/bookings", { slug: svc.slug, start, name: "Client Test", email, ticket: cfg.ticket, ...extra });
}
/** Remplit les deux créneaux (09:00 et 10:00) et réinitialise la liste d'attente. */
function reset() {
  t.app.db.exec("UPDATE bookings SET status='cancelled'; DELETE FROM waitlist; DELETE FROM outbox");
  const [a, b] = t.app.slots.getSlots(svc, monday, 1, { ignoreNotice: true });
  return [book(a.start), book(b.start)];
}

test.before(async () => {
  t = await boot();
  S = await t.session();
  monday = nextWeekday(1);
  await setting({ booking_rate_per_hour: 1000, max_open_per_email: 100 });
  res = (await post("/api/admin/resources", { name: "Cabinet", availability: [{ weekday: 1, start: "09:00", end: "11:00" }] })).json;
  svc = (await post("/api/admin/services", { name: "Séance", duration_min: 60 })).json;
});
test.after(async () => { await t.stop(); });

test("jour complet : l'API expose les créneaux complets (inscription proposée jour par jour)", async () => {
  const [b1] = reset();
  let r = await pubSlots();
  assert.equal(r.slots.length, 0);
  assert.equal(r.full.length, 2); // un jour complet est distinct d'un jour fermé
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  r = await pubSlots();
  assert.equal(r.slots.length, 1);
  assert.equal(r.full.length, 1); // un créneau libre ET un créneau complet le même jour
  // jour sans horaire : ni libre ni complet
  const tue = (await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${U.dateStr(U.addDays(U.parseDate(monday), 1))}&days=1`)).json;
  assert.deepEqual([tue.slots.length, tue.full.length], [0, 0]);
  // client : le calendrier utilise `full` (book.js) pour proposer l'inscription hors « mois vide »
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "book.js"), "utf8");
  assert.match(js, /fullDays\.has\(S\.day\)/);
});

test("mode « tous » (défaut) : chacun est prévenu, courriel avec lien de désinscription, statut offered", async () => {
  const [b1] = reset();
  assert.equal((await join("Alice A", "a@example.org")).status, 201);
  assert.equal((await join("Bob B", "b@example.org")).status, 201);
  assert.equal((await join("Alice A", "a@example.org")).status, 200); // doublon ignoré
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM waitlist").get().c, 2);
  // le courriel d'inscription porte déjà le lien de désinscription
  assert.match(mails("a@example.org")[0].body, /\/waitlist\/\d+\.[0-9a-f]{32}/);
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  const rows = t.app.db.prepare("SELECT * FROM waitlist ORDER BY id").all();
  assert.deepEqual(rows.map((w) => w.status), ["offered", "offered"]);
  assert.ok(rows.every((w) => w.expires_at == null));
  for (const e of ["a@example.org", "b@example.org"]) {
    const m = mails(e);
    assert.equal(m.length, 2);
    assert.ok(m.every((x) => /Ne plus recevoir de messages[^\n]*\/waitlist\/\d+\.[0-9a-f]{32}/.test(x.body)), "lien de désinscription dans chaque courriel");
  }
  // aucune retenue : le créneau est visible comme libre pour tous
  assert.equal((await pubSlots()).slots.length, 1);
});

test("conversion : la réservation d'un inscrit passe son entrée en converted (jamais supprimée)", async () => {
  const [b1] = reset();
  await join("Alice A", "a@example.org");
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  const free = (await pubSlots()).slots[0];
  const r = await publicBook(free.start, "a@example.org");
  assert.equal(r.status, 201);
  const w = t.app.db.prepare("SELECT * FROM waitlist").get();
  assert.equal(w.status, "converted");
  assert.ok(w.booking_id && w.resolved_at);
});

test("mode « premier inscrit » : seul le premier est servi, la place lui est retenue", async () => {
  await setting({ waitlist_mode: "first", waitlist_hold_hours: 2 });
  const [b1] = reset();
  await join("Alice A", "a@example.org"); await join("Bob B", "b@example.org"); await join("Carole C", "c@example.org");
  const t0 = Date.now();
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  const rows = t.app.db.prepare("SELECT * FROM waitlist ORDER BY id").all();
  assert.deepEqual(rows.map((w) => w.status), ["offered", "waiting", "waiting"]); // ordre d'arrivée
  assert.ok(Math.abs(rows[0].expires_at - (t0 + 2 * H)) < 5000);
  assert.equal(mails("a@example.org").filter((m) => /Une place vous est réservée/.test(m.body)).length, 1);
  assert.equal(mails("b@example.org").length, 1); // seulement l'accusé d'inscription
  const tokA = t.app.waitlist.token(rows[0].id);
  assert.match(mails("a@example.org").at(-1).body, new RegExp(`offer=${tokA.replace(".", "\\.")}`));
  // le créneau n'est pas visible comme libre pour les autres...
  assert.equal((await pubSlots()).slots.length, 0);
  assert.equal((await pubSlots()).full.length, 2);
  // ... ni réservable par un tiers
  const slotStart = rows[0].slot_start;
  assert.equal((await publicBook(slotStart, "intrus@example.org")).status, 409);
  // mais visible et réservable pour le bénéficiaire via son lien personnel
  assert.equal((await pubSlots(`&offer=${tokA}`)).slots.length, 1);
  const ok = await publicBook(slotStart, "a@example.org", { offer: tokA });
  assert.equal(ok.status, 201);
  assert.equal(wl(rows[0].id).status, "converted");
  assert.equal(wl(rows[1].id).status, "waiting"); // les suivants ne sont pas touchés
  // un lien d'offre bidon ou converti est refusé proprement
  assert.equal((await publicBook(slotStart, "z@example.org", { offer: "1.deadbeef" })).status, 404);
  assert.equal((await publicBook(slotStart, "a@example.org", { offer: tokA })).status, 410);
});

test("expiration avec horloge simulée : offre expirée → suivant, puis place de nouveau libre", async () => {
  await setting({ waitlist_mode: "first", waitlist_hold_hours: 2 });
  const [b1] = reset();
  await join("Alice A", "a@example.org"); await join("Bob B", "b@example.org");
  const t0 = Date.now();
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  const [wa, wb] = t.app.db.prepare("SELECT * FROM waitlist ORDER BY id").all();
  const slot = wa.slot_start;
  // avant l'échéance : rien ne change
  assert.deepEqual(t.app.waitlist.sweep(t0 + 1 * H), { expired: 0, reoffered: 0, past: 0 });
  assert.equal(wl(wa.id).status, "offered");
  // la retenue s'efface d'elle-même à l'échéance (horloge simulée dans les créneaux)
  const free = (now) => t.app.slots.getSlots(svc, monday, 1, { now, ignoreNotice: true }).some((x) => x.start === slot);
  assert.equal(free(t0 + 1 * H), false);
  assert.equal(free(t0 + 2 * H + 1000), true);
  // balayage à +3 h : Alice expire, Bob reçoit l'offre
  const r = t.app.waitlist.sweep(t0 + 3 * H);
  assert.deepEqual(r, { expired: 1, reoffered: 1, past: 0 });
  assert.equal(wl(wa.id).status, "expired");
  assert.equal(wl(wb.id).status, "offered");
  assert.equal(wl(wb.id).slot_start, slot);
  assert.ok(Math.abs(wl(wb.id).expires_at - (t0 + 5 * H)) < 5000);
  assert.ok(mails("a@example.org").some((m) => /n'est plus retenue/.test(m.subject) && /\/waitlist\//.test(m.body)));
  assert.ok(mails("b@example.org").some((m) => /Une place vous est réservée/.test(m.body)));
  // Bob expire à son tour : plus personne, la place redevient publique
  assert.deepEqual(t.app.waitlist.sweep(t0 + 6 * H), { expired: 1, reoffered: 0, past: 0 });
  assert.equal(wl(wb.id).status, "expired");
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM waitlist").get().c, 2); // rien n'a été supprimé
  assert.equal(free(t0 + 6 * H), true);
});

test("l'offre expirée refuse la réservation (410) même avant le balayage", async () => {
  await setting({ waitlist_mode: "first", waitlist_hold_hours: 2 });
  const [b1] = reset();
  await join("Alice A", "a@example.org");
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  const w = t.app.db.prepare("SELECT * FROM waitlist").get();
  t.app.db.prepare("UPDATE waitlist SET expires_at=? WHERE id=?").run(Date.now() - 1000, w.id);
  assert.equal((await publicBook(w.slot_start, "a@example.org", { offer: t.app.waitlist.token(w.id) })).status, 410);
});

test("désinscription : lien, statut unsubscribed, la retenue passe au suivant", async () => {
  await setting({ waitlist_mode: "first", waitlist_hold_hours: 2 });
  const [b1] = reset();
  await join("Alice A", "a@example.org"); await join("Bob B", "b@example.org");
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false });
  const [wa, wb] = t.app.db.prepare("SELECT * FROM waitlist ORDER BY id").all();
  const tok = t.app.waitlist.token(wa.id);
  assert.equal((await t.api("GET", "/waitlist/" + tok)).status, 200); // page HTML
  const info = await t.api("GET", "/api/public/waitlist/" + tok);
  assert.equal(info.json.entry.status, "offered");
  assert.equal((await t.api("GET", "/api/public/waitlist/1.00000000000000000000000000000000")).status, 404);
  const r = await t.api("POST", `/api/public/waitlist/${tok}/unsubscribe`, {});
  assert.equal(r.status, 200); assert.equal(r.json.status, "unsubscribed");
  assert.equal(wl(wa.id).status, "unsubscribed");
  assert.equal(wl(wb.id).status, "offered");
  // idempotent
  assert.equal((await t.api("POST", `/api/public/waitlist/${tok}/unsubscribe`, {})).status, 200);
});

test("admin : liste filtrée (service/jour/statut), notification manuelle, suppression", async () => {
  await setting({ waitlist_mode: "all" });
  reset();
  await join("Alice A", "a@example.org"); await join("Bob B", "b@example.org");
  let r = await t.api("GET", `/api/admin/waitlist?serviceId=${svc.id}&date=${monday}&status=waiting`, undefined, S);
  assert.equal(r.status, 200);
  assert.equal(r.json.items.length, 2); assert.equal(r.json.counts.waiting, 2);
  assert.equal((await t.api("GET", `/api/admin/waitlist?status=converted`, undefined, S)).json.items.length, 0);
  assert.equal((await t.api("GET", `/api/admin/waitlist?status=nimporte`, undefined, S)).status, 400);
  assert.equal((await t.api("GET", `/api/admin/waitlist?date=2000-01-01`, undefined, S)).json.items.length, 0);
  assert.equal((await t.api("GET", "/api/admin/waitlist")).status, 401);
  const [wa, wb] = r.json.items;
  // notification manuelle
  r = await t.api("POST", `/api/admin/waitlist/${wa.id}/notify`, {}, S);
  assert.equal(r.status, 200); assert.equal(r.json.entry.status, "offered");
  assert.ok(mails("a@example.org").some((m) => /Un créneau s'est libéré/.test(m.subject)));
  // suppression manuelle
  r = await t.api("DELETE", "/api/admin/waitlist/" + wb.id, undefined, S);
  assert.equal(r.status, 200);
  assert.equal(wl(wb.id), undefined);
  assert.equal((await t.api("DELETE", "/api/admin/waitlist/" + wb.id, undefined, S)).status, 404);
  assert.ok(t.app.db.prepare("SELECT 1 FROM audit WHERE action='waitlist.deleted'").get());
});

test("notification manuelle d'un créneau précis en mode premier inscrit : place retenue", async () => {
  await setting({ waitlist_mode: "first", waitlist_hold_hours: 4 });
  const [b1] = reset();
  await join("Alice A", "a@example.org");
  // pas de libération automatique : on annule hors liste puis on notifie à la main
  t.app.db.exec("DELETE FROM waitlist WHERE 0");
  t.app.bookings.cancel(ctx, b1.id, "", { notify: false }); // alice reçoit déjà l'offre
  const w = t.app.db.prepare("SELECT * FROM waitlist").get();
  t.app.db.prepare("UPDATE waitlist SET status='waiting', expires_at=NULL, slot_start=NULL, block_start=NULL, block_end=NULL, hold_resources=NULL WHERE id=?").run(w.id);
  const free = (await pubSlots()).slots[0];
  let r = await t.api("POST", `/api/admin/waitlist/${w.id}/notify`, { start: free.start }, S);
  assert.equal(r.status, 200); assert.equal(r.json.entry.slot_start, free.start);
  assert.equal((await pubSlots()).slots.length, 0); // retenu
  r = await t.api("POST", `/api/admin/waitlist/${w.id}/notify`, { start: free.start + 5 * 3600000 }, S);
  assert.equal(r.status, 409);
});

test("jours passés : les entrées vivantes passent en expired (statut, pas de suppression)", async () => {
  reset();
  t.app.db.prepare("INSERT INTO waitlist(service_id,date,name,email,created_at,status) VALUES(?,?,?,?,?,'waiting')").run(svc.id, "2020-01-06", "Ancien", "old@example.org", Date.now());
  const r = t.app.waitlist.sweep();
  assert.equal(r.past, 1);
  assert.equal(t.app.db.prepare("SELECT status FROM waitlist WHERE email='old@example.org'").get().status, "expired");
});

test("compatibilité RGPD : la purge par ancienneté fonctionne toujours, y compris sur les statuts v2", async () => {
  reset();
  await setting({ rgpd_waitlist_days: 30 });
  await join("Vieille", "vieille@example.org");
  const w = t.app.db.prepare("SELECT * FROM waitlist WHERE email='vieille@example.org'").get();
  t.app.db.prepare("UPDATE waitlist SET created_at=?, status='expired' WHERE id=?").run(Date.now() - 40 * 864e5, w.id);
  const out = t.app.rgpd.purge();
  assert.ok(out.waitlist_deleted >= 1);
  assert.equal(wl(w.id), undefined);
  // export / effacement d'une personne voient les entrées
  await join("Nouvelle", "nouvelle@example.org");
  assert.equal(t.app.rgpd.exportPerson("nouvelle@example.org").waitlist.length, 1);
  assert.equal(t.app.rgpd.erase(ctx, "nouvelle@example.org").waitlist, 1);
  await setting({ rgpd_waitlist_days: 0 });
});

test("réglages : valeurs par défaut = comportement historique, validation", async () => {
  const fresh0 = require("../src/settings").DEFAULTS;
  assert.equal(fresh0.waitlist_hold_hours, 24);
  assert.equal((await setting({ waitlist_mode: "bizarre" })).status, 400);
  assert.equal((await setting({ waitlist_hold_hours: 0 })).status, 400);
  const fresh = require("../src/settings").DEFAULTS;
  assert.equal(fresh.waitlist_mode, "all");
});
