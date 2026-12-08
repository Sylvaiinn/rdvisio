"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

let t, S, monday, alice, bob, carl, dana, svc, plain, combo;
const post = (url, body) => t.api("POST", url, body, S);
const patch = (url, body) => t.api("PATCH", url, body, S);
const ctx = { actorType: "system" };
const db = () => t.app.db;
const hhmm = (s) => { const p = U.localParts(s.start, "Europe/Paris"); return `${U.pad(p.h)}:${U.pad(p.mi)}`; };
const email = () => `c${Math.random().toString(36).slice(2, 9)}@example.org`;
const slotsOf = (slug, q = "") => t.api("GET", `/api/public/services/${slug}/slots?from=${monday}&days=1${q}`);
async function pub(slug, start, extra = {}) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  return t.api("POST", "/api/public/bookings", { slug, start, name: "Client Test", email: email(), ticket: cfg.ticket, ...extra });
}
const startAt = (hh) => { const [h, m] = hh.split(":").map(Number); return U.zonedToUtc(+monday.slice(0, 4), +monday.slice(5, 7), +monday.slice(8), h, m, "Europe/Paris"); };
/** Remplit un jour (les deux agendas) : la liste d'attente n'est proposée que pour un jour complet. */
function fillDay(date) {
  const out = [];
  for (const rid of [alice.id, bob.id]) for (const s of t.app.slots.getSlots(svc, date, 1, { ignoreNotice: true, onlyResource: rid })) out.push({ rid, start: s.start, b: t.app.bookings.create(ctx, { serviceId: svc.id, start: s.start, name: "Rempli", email: email(), provider: rid }, { notify: false }).booking });
  return out;
}
const unfill = () => db().prepare("UPDATE bookings SET status='cancelled' WHERE name='Rempli'").run();
const outbox = (kind) => db().prepare("SELECT * FROM outbox WHERE kind=? ORDER BY id").all(kind);

const crc = (b) => { let c, x = ~0; for (const v of b) { c = (x ^ v) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; x = (x >>> 8) ^ c; } return ~x >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(w = 8, h = 8) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(24, 90)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: 8 }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
const gif = () => { const b = Buffer.alloc(32); b.write("GIF89a"); b.writeUInt16LE(4, 6); b.writeUInt16LE(3, 8); return b; };
const put = (id, buf, s = S) => t.api("PUT", `/api/admin/resources/${id}/photo`, { data: buf.toString("base64") }, s);

test.before(async () => {
  t = await boot();
  S = await t.session();
  monday = nextWeekday(1);
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100 }, S);
  const av = [{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "14:00", end: "17:00" }];
  alice = (await post("/api/admin/resources", { name: "Alice Martin", kind: "person", priority: 1, availability: [{ weekday: 1, start: "09:00", end: "12:00" }] })).json;
  bob = (await post("/api/admin/resources", { name: "Bob <b>Durand</b>", kind: "person", priority: 2, availability: av })).json;
  carl = (await post("/api/admin/resources", { name: "Carl inactif", kind: "person", availability: av })).json;
  dana = (await post("/api/admin/resources", { name: "Dana non liée", kind: "person", availability: av })).json;
  await patch("/api/admin/resources/" + carl.id, { active: false });
  const mk = async (name, ids, extra = {}) => (await post("/api/admin/services", { name, duration_min: 60, resource_ids: ids, ...extra })).json;
  svc = await mk("Conseil", [alice.id, bob.id, carl.id]);
  plain = await mk("Sans option", [alice.id, bob.id]);
  combo = await mk("Combiné", [alice.id, bob.id], { require_all_resources: true });
});
test.after(async () => { await t.stop(); });

test("option désactivée par défaut : comportement inchangé, paramètre resource refusé", async () => {
  assert.equal(svc.client_choice, false);
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const s = cfg.services.find((x) => x.slug === svc.slug);
  assert.equal(s.client_choice, undefined); assert.equal(s.providers, undefined);
  const base = await slotsOf(svc.slug);
  assert.equal(base.status, 200);
  let r = await slotsOf(svc.slug, `&resource=${alice.id}`);
  assert.equal(r.status, 400);
  r = await pub(svc.slug, startAt("10:00"), { resource: alice.id });
  assert.equal(r.status, 400);
  r = await pub(svc.slug, startAt("10:00"));
  assert.equal(r.status, 201);
  assert.equal(r.json.booking.provider, undefined);
  const b = db().prepare("SELECT resource_chosen,resource_id FROM bookings WHERE ref=?").get(r.json.ref);
  assert.equal(b.resource_chosen, 0); assert.equal(b.resource_id, alice.id); // attribution automatique par priorité
  t.app.bookings.cancel(ctx, db().prepare("SELECT id FROM bookings WHERE ref=?").get(r.json.ref).id, "", { notify: false });
  const w = await t.api("POST", "/api/public/waitlist", { slug: svc.slug, date: monday, name: "Zoé Test", email: email(), resource: alice.id, ticket: (await t.api("GET", "/api/public/config")).json.ticket });
  assert.equal(w.status, 400);
});

test("ressources combinées : l'option est refusée (serveur), dans les deux sens", async () => {
  let r = await patch("/api/admin/services/" + combo.id, { client_choice: true });
  assert.equal(r.status, 400); assert.match(r.json.error, /incompatible/);
  r = await patch("/api/admin/services/" + svc.id, { client_choice: true, require_all_resources: true });
  assert.equal(r.status, 400);
  r = await post("/api/admin/services", { name: "Combo bis", duration_min: 30, require_all_resources: true, client_choice: true });
  assert.equal(r.status, 400);
  // activé d'abord, puis exiger toutes les ressources : refusé aussi
  r = await patch("/api/admin/services/" + svc.id, { client_choice: true });
  assert.equal(r.status, 200); assert.equal(r.json.client_choice, true);
  r = await patch("/api/admin/services/" + svc.id, { require_all_resources: true });
  assert.equal(r.status, 400);
  assert.equal(db().prepare("SELECT require_all_resources r FROM services WHERE id=?").get(svc.id).r, 0);
  // l'API publique n'expose rien pour un service combiné même si la base était forcée
  db().prepare("UPDATE services SET client_choice=1 WHERE id=?").run(combo.id);
  const s = (await t.api("GET", "/api/public/config")).json.services.find((x) => x.slug === combo.slug);
  assert.equal(s.providers, undefined);
  assert.equal((await slotsOf(combo.slug, `&resource=${alice.id}`)).status, 400);
  db().prepare("UPDATE services SET client_choice=0 WHERE id=?").run(combo.id);
});

test("fiche publique : seuls les agendas actifs liés, description, nom échappé côté client", async () => {
  let r = await patch("/api/admin/resources/" + alice.id, { description: "x".repeat(281) });
  assert.equal(r.status, 400);
  r = await patch("/api/admin/resources/" + alice.id, { description: "Conseil en gestion, 10 ans d'expérience." });
  assert.equal(r.status, 200); assert.equal(r.json.description, "Conseil en gestion, 10 ans d'expérience.");
  assert.equal((await patch("/api/admin/resources/" + bob.id, { description: "y".repeat(280) })).status, 200);
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const s = cfg.services.find((x) => x.slug === svc.slug);
  assert.equal(s.client_choice, true);
  assert.deepEqual(s.providers.map((p) => p.id), [alice.id, bob.id]); // ni Carl (inactif) ni Dana (non liée)
  assert.equal(s.providers[0].description, "Conseil en gestion, 10 ans d'expérience.");
  assert.equal(s.providers[0].photo_url, null);
  assert.equal(JSON.stringify(s).includes("photo\":"), false); // jamais de contenu binaire dans la configuration
  assert.equal(cfg.services.find((x) => x.slug === plain.slug).providers, undefined);
  // le code client ne construit jamais de HTML à partir de ces textes
  const js = fs.readFileSync(path.join(__dirname, "../public/book.js"), "utf8");
  assert.ok(!/innerHTML/.test(js.slice(js.indexOf("function providerPicker"), js.indexOf("async function shiftMonth"))));
});

test("créneaux filtrés par agenda ; agenda non lié, inactif ou invalide : 400", async () => {
  const all = (await slotsOf(svc.slug)).json.slots.map(hhmm);
  const a = (await slotsOf(svc.slug, `&resource=${alice.id}`)).json.slots.map(hhmm);
  const b = (await slotsOf(svc.slug, `&resource=${bob.id}`)).json.slots.map(hhmm);
  assert.deepEqual(a, ["09:00", "10:00", "11:00"]);
  assert.deepEqual(b, ["09:00", "10:00", "11:00", "14:00", "15:00", "16:00"]);
  assert.deepEqual(all, b);
  for (const bad of [dana.id, carl.id, 99999, "abc", "1;2", "-1"]) assert.equal((await slotsOf(svc.slug, `&resource=${bad}`)).status, 400, String(bad));
  assert.equal((await slotsOf(svc.slug, "&resource=")).status, 200); // vide = sans préférence
  const e = (await slotsOf(svc.slug, `&resource=${dana.id}`)).json;
  assert.match(e.error, /prestataire/i);
  const en = await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${monday}&days=1&resource=${dana.id}`, undefined, { headers: { "accept-language": "en" } });
  assert.match(en.json.error, /provider/i);
});

test("jours complets (liste d'attente) et mois tiennent compte de l'agenda", async () => {
  // Alice complète à 09:00 ; Bob libre : le créneau est complet pour Alice seulement
  const s = startAt("09:00");
  t.app.bookings.create(ctx, { serviceId: svc.id, start: s, name: "Occupe Alice", email: email(), provider: alice.id }, { notify: false });
  const ra = (await slotsOf(svc.slug, `&resource=${alice.id}`)).json;
  assert.ok(!ra.slots.some((x) => x.start === s));
  assert.ok(ra.full.some((x) => x.start === s));
  const rb = (await slotsOf(svc.slug, `&resource=${bob.id}`)).json;
  assert.ok(rb.slots.some((x) => x.start === s));
  assert.ok(!rb.full.some((x) => x.start === s));
});

test("réservation sur l'agenda choisi, confirmation, page de gestion ; conflit = slot_taken, jamais un autre agenda", async () => {
  const s = startAt("10:00");
  const r = await pub(svc.slug, s, { resource: bob.id });
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.booking.provider, { name: "Bob <b>Durand</b>" });
  const row = db().prepare("SELECT resource_id,resource_chosen FROM bookings WHERE ref=?").get(r.json.ref);
  assert.deepEqual({ ...row }, { resource_id: bob.id, resource_chosen: 1 });
  const m = await t.api("GET", `/api/public/bookings/${r.json.token}`);
  assert.equal(m.json.booking.provider.name, "Bob <b>Durand</b>");
  // même créneau, même agenda : refusé (Alice est libre à 10:00 mais n'est jamais substituée)
  const again = await pub(svc.slug, s, { resource: bob.id });
  assert.equal(again.status, 409); assert.match(again.json.error, /plus disponible/);
  assert.equal(db().prepare("SELECT COUNT(*) c FROM bookings WHERE start_ts=? AND resource_id=? AND status='confirmed'").get(s, alice.id).c, 0);
  // agenda non proposé : 400 à la réservation aussi
  for (const bad of [dana.id, carl.id, 424242, "x"]) assert.equal((await pub(svc.slug, startAt("11:00"), { resource: bad })).status, 400, String(bad));
  // sans préférence au même créneau : attribué automatiquement à Alice (libre), et rien n'est affiché
  const np = await pub(svc.slug, s);
  assert.equal(np.status, 201); assert.equal(np.json.booking.provider, undefined);
  assert.equal(db().prepare("SELECT resource_id,resource_chosen FROM bookings WHERE ref=?").get(np.json.ref).resource_id, alice.id);
  // l'admin voit le prestataire
  const list = await t.api("GET", "/api/admin/bookings?limit=50", undefined, S);
  assert.equal(list.json.items.find((x) => x.ref === r.json.ref).provider_name, "Bob <b>Durand</b>");
  assert.equal(list.json.items.find((x) => x.ref === np.json.ref).provider_name, null);
});

test("déplacement : l'agenda choisi est conservé, jamais de changement silencieux", async () => {
  const r = await pub(svc.slug, startAt("14:00"), { resource: bob.id });
  assert.equal(r.status, 201);
  const tok = r.json.token;
  const sl = (await t.api("GET", `/api/public/bookings/${tok}/slots?from=${monday}&days=1`)).json;
  assert.equal(sl.provider.name, "Bob <b>Durand</b>");
  // 10:00 est pris chez Bob : absent de la liste alors qu'Alice y est libre
  assert.deepEqual(sl.slots.map(hhmm), ["09:00", "11:00", "14:00", "15:00", "16:00"]);
  assert.ok(!sl.slots.some((x) => x.start === startAt("10:00")));
  const mv = await t.api("POST", `/api/public/bookings/${tok}/move`, { start: startAt("10:00") });
  assert.equal(mv.status, 409);
  const ok = await t.api("POST", `/api/public/bookings/${tok}/move`, { start: startAt("15:00") });
  assert.equal(ok.status, 200); assert.equal(ok.json.booking.provider.name, "Bob <b>Durand</b>");
  assert.equal(db().prepare("SELECT resource_id FROM bookings WHERE ref=?").get(r.json.ref).resource_id, bob.id);
  // l'agenda devient inactif : la réservation reste, aucun créneau proposé, aucune bascule
  await patch("/api/admin/resources/" + bob.id, { active: false });
  const none = (await t.api("GET", `/api/public/bookings/${tok}/slots?from=${monday}&days=1`)).json;
  assert.deepEqual(none.slots, []); assert.equal(none.provider.name, "Bob <b>Durand</b>");
  assert.equal((await t.api("POST", `/api/public/bookings/${tok}/move`, { start: startAt("16:00") })).status, 409);
  assert.equal((await t.api("GET", `/api/public/bookings/${tok}`)).json.booking.status, "confirmed");
  assert.deepEqual((await t.api("GET", "/api/public/config")).json.services.find((x) => x.slug === svc.slug).providers.map((p) => p.id), [alice.id]);
  // annulation toujours possible
  assert.equal((await t.api("POST", `/api/public/bookings/${tok}/cancel`, {})).status, 200);
  await patch("/api/admin/resources/" + bob.id, { active: true });
});

test("réservation sans préférence : déplacement inchangé (agenda libre quelconque)", async () => {
  const r = await pub(svc.slug, startAt("16:00"));
  assert.equal(r.status, 201);
  const sl = (await t.api("GET", `/api/public/bookings/${r.json.token}/slots?from=${monday}&days=1`)).json;
  assert.equal(sl.provider, undefined);
  assert.ok(sl.slots.length >= 3);
});

test("liste d'attente : inscription mémorise l'agenda ; seuls les inscrits correspondants sont prévenus", async () => {
  await t.api("PUT", "/api/admin/settings", { waitlist_enabled: true, waitlist_mode: "all" }, S);
  const cfg = () => t.api("GET", "/api/public/config").then((x) => x.json.ticket);
  const join = async (body) => t.api("POST", "/api/public/waitlist", { slug: svc.slug, date: monday, name: "Inscrit Test", ticket: await cfg(), ...body });
  const ea = email(), eb = email(), en = email();
  const filled = fillDay(monday);
  assert.equal((await join({ email: ea, resource: alice.id })).status, 201);
  assert.equal((await join({ email: eb, resource: bob.id })).status, 201);
  assert.equal((await join({ email: en })).status, 201);
  assert.equal((await join({ email: email(), resource: dana.id })).status, 400);
  const rows = db().prepare("SELECT email,resource_id FROM waitlist WHERE date=? AND email IN (?,?,?)").all(monday, ea, eb, en);
  assert.equal(rows.find((x) => x.email === ea).resource_id, alice.id);
  assert.equal(rows.find((x) => x.email === en).resource_id, null);
  // le courriel d'inscription affiche le prestataire
  assert.match(outbox("waitlist").find((m) => m.to_addr === ea).body, /Prestataire : Alice Martin/);
  assert.doesNotMatch(outbox("waitlist").find((m) => m.to_addr === en).body, /Prestataire/);
  // libération d'une place chez Alice : Alice-inscrit et sans-préférence prévenus, pas l'inscrit de Bob
  const bk = filled.find((x) => x.rid === alice.id && x.start === startAt("11:00")).b;
  const before = outbox("waitlist").length;
  t.app.bookings.cancel(ctx, bk.id, "", { notify: false });
  const sent = outbox("waitlist").slice(before);
  assert.deepEqual(sent.map((m) => m.to_addr).sort(), [ea, en].sort());
  assert.match(sent.find((m) => m.to_addr === ea).body, /Prestataire : Alice Martin/);
  const st = (e) => db().prepare("SELECT status FROM waitlist WHERE email=?").get(e).status;
  assert.equal(st(eb), "waiting"); assert.equal(st(ea), "offered");
  // page personnelle de l'inscrit : prestataire affiché
  const w = db().prepare("SELECT id FROM waitlist WHERE email=?").get(ea);
  const page = await t.api("GET", `/api/public/waitlist/${t.app.waitlist.token(w.id)}`);
  assert.equal(page.json.entry.provider.name, "Alice Martin");
  unfill();
});

test("liste d'attente mode « premier inscrit » : la retenue réserve sur l'agenda choisi", async () => {
  await t.api("PUT", "/api/admin/settings", { waitlist_enabled: true, waitlist_mode: "first", waitlist_hold_hours: 24 }, S);
  db().prepare("DELETE FROM waitlist").run();
  const date = nextWeekday(1, 5);
  const start = U.zonedToUtc(+date.slice(0, 4), +date.slice(5, 7), +date.slice(8), 14, 0, "Europe/Paris");
  const eb = email(), ea = email();
  fillDay(date);
  const tk = (await t.api("GET", "/api/public/config")).json.ticket;
  assert.equal((await t.api("POST", "/api/public/waitlist", { slug: svc.slug, date, name: "Pour Bob", email: eb, resource: bob.id, ticket: tk })).status, 201);
  const tk2 = (await t.api("GET", "/api/public/config")).json.ticket;
  assert.equal((await t.api("POST", "/api/public/waitlist", { slug: svc.slug, date, name: "Pour Alice", email: ea, resource: alice.id, ticket: tk2 })).status, 201);
  // une place se libère chez Alice (14:00 : Alice est fermée, la réservation est faite par force) → seul l'inscrit d'Alice est servi
  const bk = t.app.bookings.create(ctx, { serviceId: svc.id, start, name: "Force", email: email(), provider: alice.id }, { notify: false, force: true }).booking;
  t.app.bookings.cancel(ctx, bk.id, "", { notify: false });
  const wa = db().prepare("SELECT * FROM waitlist WHERE email=?").get(ea), wb = db().prepare("SELECT * FROM waitlist WHERE email=?").get(eb);
  assert.equal(wb.status, "waiting");
  assert.equal(wa.status, "offered");
  assert.deepEqual(JSON.parse(wa.hold_resources), [alice.id]);
  // et le lien de l'offre ramène sur le bon prestataire
  const mail = outbox("waitlist").filter((m) => m.to_addr === ea).pop();
  assert.match(mail.body, new RegExp(`resource=${alice.id}`));
  unfill();
  await t.api("PUT", "/api/admin/settings", { waitlist_mode: "all" }, S);
});

test("photo : valide, invalide, SVG refusé, route publique, cache, audit, suppression", async () => {
  assert.equal((await t.api("GET", `/api/public/resources/${alice.id}/photo`)).status, 404); // pas de photo
  const img = png(40, 40);
  let r = await put(alice.id, img);
  assert.equal(r.status, 200); assert.equal(r.json.photo.mime, "image/png"); assert.equal(r.json.photo.w, 40);
  assert.match(r.json.photo_url, new RegExp(`^/api/public/resources/${alice.id}/photo\\?v=[0-9a-f]{16}$`));
  const res = await fetch(t.base + r.json.photo_url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(res.headers.get("cache-control"), /immutable/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), img);
  const etag = res.headers.get("etag");
  assert.equal((await fetch(t.base + `/api/public/resources/${alice.id}/photo`, { headers: { "if-none-match": etag } })).status, 304);
  // la configuration publique pointe sur la photo, l'admin ne reçoit jamais l'octet
  const cfg = (await t.api("GET", "/api/public/config")).json;
  assert.equal(cfg.services.find((x) => x.slug === svc.slug).providers[0].photo_url, r.json.photo_url);
  const adm = (await t.api("GET", "/api/admin/resources", undefined, S)).json.items.find((x) => x.id === alice.id);
  assert.equal(adm.has_photo, true); assert.equal("photo" in adm, false);
  // refus
  const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  r = await put(bob.id, svg); assert.equal(r.status, 400); assert.match(r.json.error, /SVG/);
  assert.equal((await put(bob.id, gif())).status, 400);
  assert.equal((await put(bob.id, Buffer.from("MZ" + "x".repeat(100)))).status, 400);
  assert.equal((await put(bob.id, Buffer.alloc(256 * 1024 + 1, 1))).status, 413);
  assert.equal((await put(bob.id, png(1025, 10))).status, 400);
  assert.equal((await t.api("PUT", `/api/admin/resources/${bob.id}/photo`, { data: "pas du base64 !" }, S)).status, 400);
  assert.equal((await t.api("PUT", `/api/admin/resources/${bob.id}/photo`, {}, S)).status, 400);
  assert.equal((await put(99999, img)).status, 404);
  assert.equal((await t.api("GET", `/api/public/resources/${bob.id}/photo`)).status, 404);
  // droits : sans session, refus ; CSRF requis
  assert.ok([401, 403].includes((await t.api("PUT", `/api/admin/resources/${bob.id}/photo`, { data: img.toString("base64") })).status));
  assert.ok([401, 403].includes((await t.api("PUT", `/api/admin/resources/${bob.id}/photo`, { data: img.toString("base64") }, { cookie: S.cookie })).status));
  // audit : sans contenu
  const aud = db().prepare("SELECT action,detail FROM audit WHERE action LIKE 'resource.photo_%' ORDER BY id").all();
  assert.deepEqual(aud.map((x) => x.action), ["resource.photo_set"]);
  assert.ok(!aud[0].detail.includes(img.toString("base64").slice(0, 30)));
  assert.equal(JSON.parse(aud[0].detail).mime, "image/png");
  // agenda inactif : photo non publique
  await patch("/api/admin/resources/" + alice.id, { active: false });
  assert.equal((await t.api("GET", `/api/public/resources/${alice.id}/photo`)).status, 404);
  await patch("/api/admin/resources/" + alice.id, { active: true });
  // suppression de la photo
  r = await t.api("DELETE", `/api/admin/resources/${alice.id}/photo`, undefined, S);
  assert.equal(r.status, 200);
  assert.equal((await t.api("GET", `/api/public/resources/${alice.id}/photo`)).status, 404);
  assert.deepEqual(db().prepare("SELECT action FROM audit WHERE action LIKE 'resource.photo_%' ORDER BY id").all().map((x) => x.action), ["resource.photo_set", "resource.photo_removed"]);
  await t.api("DELETE", `/api/admin/resources/${alice.id}/photo`, undefined, S); // idempotent, pas de nouvelle entrée d'audit
  assert.equal(db().prepare("SELECT COUNT(*) c FROM audit WHERE action='resource.photo_removed'").get().c, 1);
});

test("suppression d'un agenda : la photo disparaît avec lui", async () => {
  const x = (await post("/api/admin/resources", { name: "Éphémère", availability: [] })).json;
  assert.equal((await put(x.id, png())).status, 200);
  assert.equal((await t.api("DELETE", "/api/admin/resources/" + x.id, undefined, S)).status, 200);
  assert.equal(db().prepare("SELECT COUNT(*) c FROM resources WHERE id=?").get(x.id).c, 0);
  assert.equal((await t.api("GET", `/api/public/resources/${x.id}/photo`)).status, 404);
});

test("courriel, ICS, jeton de modèle, SMS et RGPD portent le prestataire (choisi seulement)", async () => {
  const before = db().prepare("SELECT MAX(id) m FROM outbox").get().m || 0;
  const chosen = await pub(svc.slug, startAt("11:00"), { resource: alice.id, lang: "fr" });
  assert.equal(chosen.status, 201);
  const auto = await pub(plain.slug, startAt("14:00"), { lang: "fr" });
  assert.equal(auto.status, 201);
  const mails = db().prepare("SELECT * FROM outbox WHERE id>? AND kind='confirmation' ORDER BY id").all(before);
  const m1 = mails.find((m) => m.body.includes(chosen.json.ref)), m2 = mails.find((m) => m.body.includes(auto.json.ref));
  assert.match(m1.body, /Prestataire : Alice Martin/);
  assert.match(m1.html, /Prestataire/); assert.match(m1.html, /Alice Martin/);
  assert.match(m1.ics.replace(/\r\n /g, ""), /DESCRIPTION:[^\r\n]*Prestataire : Alice Martin/);
  assert.doesNotMatch(m2.body, /Prestataire/); assert.doesNotMatch(m2.ics, /Prestataire/);
  // anglais
  const en = await pub(svc.slug, startAt("09:00"), { resource: bob.id, lang: "en" });
  assert.equal(en.status, 201);
  assert.match(db().prepare("SELECT body FROM outbox WHERE body LIKE ? ORDER BY id DESC").get("%" + en.json.ref + "%").body, /Provider: Bob/);
  // ICS téléchargeable
  const ics = await fetch(t.base + `/booking/${chosen.json.token}/ics`);
  assert.match((await ics.text()).replace(/\r\n /g, ""), /Prestataire : Alice Martin/);
  // jeton de modèle (liste blanche) : accepté, rendu, vide si sans préférence
  const E = require("../src/emailtpl");
  assert.ok(E.TOKENS.includes("provider_name"));
  const put1 = await t.api("PUT", "/api/admin/email/template", { type: "confirmation", lang: "fr", subject: "RDV {{provider_name}}", body: "Avec : {{provider_name}}\n\n{{details}}" }, S);
  assert.equal(put1.status, 200);
  const b1 = t.app.bookings.getById(db().prepare("SELECT id FROM bookings WHERE ref=?").get(chosen.json.ref).id);
  const b2 = t.app.bookings.getById(db().prepare("SELECT id FROM bookings WHERE ref=?").get(auto.json.ref).id);
  assert.match(t.app.mail.compose("confirmation", b1, {}).subject, /RDV Alice Martin/);
  assert.equal(t.app.mail.compose("confirmation", b2, {}).subject, "RDV");
  assert.equal(t.app.mail.values(b1, "fr").provider_name, "Alice Martin");
  assert.equal(t.app.mail.values(b2, "fr").provider_name, "");
  assert.equal((await t.api("PUT", "/api/admin/email/template", { type: "confirmation", lang: "fr", reset: true }, S)).status, 200);
  // SMS : même jeton
  assert.match(t.app.sms.render("{{provider_name}} / {{ref}}", t.app.mail.values(b1, "fr")), /^Alice Martin \//);
  // RGPD : l'export montre le prestataire
  const ex = (await t.api("GET", `/api/admin/rgpd/export?email=${encodeURIComponent(b1.email)}`, undefined, S)).json;
  assert.equal(ex.bookings[0].provider_name, "Alice Martin");
});

test("MCP : client_choice listé, création avec resource, refus si non proposé", async () => {
  const tk = await post("/api/admin/tokens", { name: "mcp", scopes: ["read", "write"] });
  const call = async (name, args) => { const r = await t.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { token: tk.json.token }); return r.json.result; };
  const list = JSON.parse((await call("list_services", {})).content[0].text);
  assert.equal(list.find((s) => s.id === svc.id).client_choice, 1);
  assert.equal(list.find((s) => s.id === plain.id).client_choice, 0);
  const ok = await call("create_booking", { serviceId: svc.id, start: startAt("15:00"), name: "Via MCP", email: email(), resource: bob.id });
  assert.ok(!ok.isError); assert.equal(JSON.parse(ok.content[0].text).provider_name, "Bob <b>Durand</b>");
  assert.ok((await call("create_booking", { serviceId: svc.id, start: startAt("16:00"), name: "Via MCP", email: email(), resource: dana.id })).isError);
  assert.ok((await call("create_booking", { serviceId: plain.id, start: startAt("16:00"), name: "Via MCP", email: email(), resource: bob.id })).isError);
  const bk = JSON.parse((await call("list_bookings", { limit: 50 })).content[0].text);
  assert.ok(bk.some((b) => b.provider_name === "Bob <b>Durand</b>"));
});

test("service désactivé pour le choix : les réservations existantes gardent leur prestataire", async () => {
  const later = nextWeekday(1, 12);
  const at = U.zonedToUtc(+later.slice(0, 4), +later.slice(5, 7), +later.slice(8), 16, 0, "Europe/Paris");
  const r = await pub(svc.slug, at, { resource: bob.id });
  assert.equal(r.status, 201);
  assert.equal((await patch("/api/admin/services/" + svc.id, { client_choice: false })).status, 200);
  const m = await t.api("GET", `/api/public/bookings/${r.json.token}`);
  assert.equal(m.json.booking.provider.name, "Bob <b>Durand</b>");
  const sl = (await t.api("GET", `/api/public/bookings/${r.json.token}/slots?from=${later}&days=1`)).json;
  assert.equal(sl.provider, undefined); // option retirée : déplacement libre, comme un service ordinaire
  assert.equal((await slotsOf(svc.slug, `&resource=${bob.id}`)).status, 400);
  assert.equal((await patch("/api/admin/services/" + svc.id, { client_choice: true })).status, 200);
});

test("i18n : clés client présentes et à parité fr/en", () => {
  const dir = path.join(__dirname, "../src/locales");
  const fr = JSON.parse(fs.readFileSync(path.join(dir, "fr.json"), "utf8")), en = JSON.parse(fs.readFileSync(path.join(dir, "en.json"), "utf8"));
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
  for (const k of ["err.provider_disabled", "err.provider_invalid", "mail.detail.provider", "wlm.provider", "provider.title", "provider.any", "provider.any_hint", "provider.label", "provider.only_slots", "wl.provider", "wlp.provider", "manage.provider_none", "manage.provider_new", "am.tok.provider_name"]) {
    assert.ok(fr[k] && en[k], k);
    assert.deepEqual((fr[k].match(/\{\w+\}/g) || []).sort(), (en[k].match(/\{\w+\}/g) || []).sort(), "variables " + k);
  }
  assert.equal(fr["provider.any"], "Sans préférence");
});

test("migration : un seul bloc ajouté, colonnes attendues, valeurs par défaut neutres", () => {
  const cols = (tb) => db().prepare(`PRAGMA table_info(${tb})`).all();
  const d = (tb, c) => cols(tb).find((x) => x.name === c);
  assert.equal(d("services", "client_choice").dflt_value, "0");
  assert.equal(d("bookings", "resource_chosen").dflt_value, "0");
  assert.equal(d("resources", "description").dflt_value, "''");
  assert.ok(d("resources", "photo") && d("resources", "photo_hash") && d("resources", "photo_mime"));
  assert.ok(d("waitlist", "resource_id"));
});
