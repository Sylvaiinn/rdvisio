"use strict";
// v19-feat : n5 paiement tardif, n6 variables du lien de paiement, n10 fuseau, n11 statut du courriel, n12 modèles, n13 intégrations, n14 pas des créneaux.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { boot, nextWeekday } = require("./helper");
const dbm = require("../src/db");

let t, S, monday, svc, plain, secret;
const post = (url, body) => t.api("POST", url, body, S);
const put = (url, body) => t.api("PUT", url, body, S);
const get = (url) => t.api("GET", url, undefined, S);
const patch = (url, body) => t.api("PATCH", url, body, S);
const row = (id) => t.app.db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
const em = () => `v${Math.random().toString(36).slice(2, 9)}@example.org`;
const PAY = "https://pay.example.org/c?ref={ref}&mail={email}&cents={amount_cents}&x={other}";
let n = 0;
async function book(service, extra = {}) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const slots = t.app.slots.getSlots(service, monday, 1, { ignoreNotice: true });
  const start = (extra.start) || slots[n++ % slots.length].start;
  const r = await t.api("POST", "/api/public/bookings", { slug: service.slug, start, name: "Client Test", email: em(), ticket: cfg.ticket, ...extra });
  return r;
}
let tick = 0;
const hook = (body) => {
  const ts = String(Math.floor(Date.now() / 1000) + tick++), // horodatage distinct : un appel identique serait refusé comme rejeu
    text = JSON.stringify(body);
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.${text}`).digest("hex");
  return fetch(t.base + "/api/public/payment/confirm", { method: "POST", headers: { "content-type": "application/json", "x-payment-timestamp": ts, "x-payment-signature": sig }, body: text });
};
const clear = () => t.app.db.exec("UPDATE bookings SET status='cancelled'; DELETE FROM outbox; DELETE FROM waitlist");

test.before(async () => {
  t = await boot();
  S = await t.session();
  monday = nextWeekday(1);
  await put("/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100 });
  await post("/api/admin/resources", { name: "Cabinet", availability: [{ weekday: 1, start: "09:00", end: "13:00" }] });
  svc = (await post("/api/admin/services", { name: "Consultation", duration_min: 60, price_cents: 6000, deposit_cents: 1500, payment_url: PAY })).json;
  plain = (await post("/api/admin/services", { name: "Sans paiement", duration_min: 60 })).json;
});
test.after(async () => { await t.stop(); });

test("n14 : slot_step validé, pris en compte par les créneaux et la réservation", async () => {
  assert.equal(plain.slot_step, null);
  assert.equal((await patch(`/api/admin/services/${plain.id}`, { slot_step: 7 })).status, 400);
  assert.equal((await patch(`/api/admin/services/${plain.id}`, { slot_step: "x" })).status, 400);
  const base = t.app.slots.getSlots(t.app.bookings.getService(plain.id), monday, 1, { ignoreNotice: true });
  assert.equal(base.length, 4); // 9h-13h par pas de 60
  const r = await patch(`/api/admin/services/${plain.id}`, { slot_step: 30 });
  assert.equal(r.status, 200); assert.equal(r.json.slot_step, 30);
  const s30 = t.app.slots.getSlots(t.app.bookings.getService(plain.id), monday, 1, { ignoreNotice: true });
  assert.equal(s30.length, 7);
  assert.equal(s30[1].start - s30[0].start, 30 * 60000);
  const ok = await book(plain, { start: s30[1].start });
  assert.equal(ok.status, 201);
  const off = await book(plain, { start: s30[2].start + 15 * 60000 });
  assert.equal(off.status, 409);
  clear();
  assert.equal((await patch(`/api/admin/services/${plain.id}`, { slot_step: null })).json.slot_step, null);
  assert.equal(t.app.slots.getSlots(t.app.bookings.getService(plain.id), monday, 1, { ignoreNotice: true }).length, 4);
  assert.equal(dbm.schemaVersion, 10);
  clear();
});

test("n6 : le lien de paiement accepte ref, email et amount_cents", async () => {
  await put("/api/admin/settings", { payment_enabled: true, payment_expiry_min: 60 });
  secret = (await post("/api/admin/payment/secret", {})).json.secret;
  const r = await book(svc, { email: "jean+test@example.org" });
  assert.equal(r.status, 201);
  const url = r.json.booking.payment.url;
  assert.equal(url, `https://pay.example.org/c?ref=${r.json.ref}&mail=${encodeURIComponent("jean+test@example.org")}&cents=1500&x={other}`);
  assert.match(url, /mail=jean%2Btest%40example\.org/);
  // le webhook retrouve la réservation par ref
  const w = await hook({ ref: r.json.ref });
  assert.equal(w.status, 200); assert.equal((await w.json()).status, "confirmed");
  clear();
});

test("n5 : paiement reçu après expiration : 200, audit, courriel, indicateur, puis rétablissement", async () => {
  await put("/api/admin/settings", { notify_email: "pro@example.org" });
  const r = await book(svc);
  assert.equal(r.status, 201);
  const id = t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(r.json.ref).id;
  t.app.db.prepare("UPDATE bookings SET payment_expires_at=? WHERE id=?").run(Date.now() - 1000, id);
  t.app.payment.sweep();
  assert.equal(row(id).status, "cancelled");
  t.app.db.exec("DELETE FROM outbox");
  assert.equal((await get(`/api/admin/bookings/${id}`)).json.late_payment, false);
  const w = await hook({ ref: r.json.ref });
  assert.equal(w.status, 200);
  const j = await w.json(); assert.equal(j.late_payment, true); assert.equal(j.status, "cancelled");
  assert.equal(row(id).status, "cancelled");
  assert.equal((await get(`/api/admin/bookings/${id}`)).json.late_payment, true);
  const mails = t.app.db.prepare("SELECT * FROM outbox WHERE to_addr='pro@example.org'").all();
  assert.equal(mails.length, 1); assert.match(mails[0].subject, new RegExp(r.json.ref));
  assert.equal(t.app.audit.query({ action: "payment.late" }).length, 1);
  // second appel : toujours 200, pas de second courriel
  const w2 = await hook({ ref: r.json.ref }); assert.equal(w2.status, 200);
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM outbox WHERE to_addr='pro@example.org'").get().c, 1);
  // créneau repris par un autre : information claire, rien ne change
  const start = row(id).start_ts;
  const other = await book(plain, { start });
  assert.equal(other.status, 201);
  const bad = await post(`/api/admin/bookings/${id}/restore-paid`, {});
  assert.equal(bad.status, 409); assert.match(bad.json.error, /plus libre/);
  assert.equal(row(id).status, "cancelled");
  t.app.db.prepare("UPDATE bookings SET status='cancelled' WHERE source='public' AND id<>?").run(id);
  const ok = await post(`/api/admin/bookings/${id}/restore-paid`, {});
  assert.equal(ok.status, 200); assert.equal(ok.json.status, "confirmed"); assert.ok(ok.json.paid_at); assert.equal(ok.json.late_payment, false);
  assert.equal(t.app.audit.query({ action: "booking.restored_paid" }).length, 1);
  // réservation non annulée : refusé
  assert.equal((await post(`/api/admin/bookings/${id}/restore-paid`, {})).status, 409);
  clear();
});

test("n10 : changement de fuseau avec rendez-vous futurs : 409 + count, sauf confirm:true", async () => {
  const r = await book(plain); assert.equal(r.status, 201);
  const a = await put("/api/admin/settings", { tz: "Europe/Lisbon" });
  assert.equal(a.status, 409); assert.equal(a.json.count, 1);
  assert.equal(t.app.settings.get("tz"), "Europe/Paris");
  // même fuseau : aucune confirmation
  assert.equal((await put("/api/admin/settings", { tz: "Europe/Paris" })).status, 200);
  const b = await put("/api/admin/settings", { tz: "Europe/Lisbon", confirm: true });
  assert.equal(b.status, 200); assert.equal(t.app.settings.get("tz"), "Europe/Lisbon");
  const ev = t.app.audit.query({ action: "settings.tz_changed" });
  assert.equal(ev.length, 1); assert.equal(ev[0].detail.future_bookings, 1);
  assert.equal((await put("/api/admin/settings", { tz: "Europe/Paris", confirm: true })).status, 200);
  // sans rendez-vous futur : pas de confirmation
  clear();
  assert.equal((await put("/api/admin/settings", { tz: "Europe/Lisbon" })).status, 200);
  assert.equal((await put("/api/admin/settings", { tz: "Europe/Paris" })).status, 200);
});

test("n11 : statut du courriel de confirmation (disabled, sent, not_sent)", async () => {
  // aucun SMTP : disabled
  const a = await book(plain);
  assert.equal(a.json.email_status, "disabled"); assert.equal(a.json.booking.email_status, "disabled");
  // SMTP configuré : courriel en file = sent
  const orig = t.app.mail.smtpConfig; t.app.mail.smtpConfig = () => ({ host: "smtp.invalid" });
  try {
    const b = await book(plain);
    assert.equal(b.json.email_status, "sent");
    assert.equal((await t.api("GET", `/api/public/bookings/${b.json.token}`)).json.booking.email_status, "sent");
    t.app.db.prepare("UPDATE outbox SET status='failed' WHERE to_addr=?").run(b.json.booking.email);
    assert.equal((await t.api("GET", `/api/public/bookings/${b.json.token}`)).json.booking.email_status, "not_sent");
  } finally { t.app.mail.smtpConfig = orig; }
  // les pages affichent le statut et le lien de gestion
  const fs = require("node:fs");
  for (const f of ["book.js", "manage.js"]) assert.match(fs.readFileSync(require("node:path").join(__dirname, "..", "public", f), "utf8"), /email_status|mailStatusBlock/);
  clear();
});

test("n12 : modèle sur instance non vide : 409 + items, confirm:true, pas de doublon de service", async () => {
  const before = t.app.db.prepare("SELECT COUNT(*) c FROM services").get().c;
  const a = await post("/api/admin/templates/formation/apply", {});
  assert.equal(a.status, 409); assert.ok(Array.isArray(a.json.items));
  assert.ok(a.json.items.some((x) => /Atelier collectif/.test(x)));
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM services").get().c, before);
  const b = await post("/api/admin/templates/formation/apply", { confirm: true });
  assert.equal(b.status, 200); assert.equal(b.json.created, 2);
  const again = await post("/api/admin/templates/formation/apply", { confirm: true });
  assert.equal(again.status, 200); assert.equal(again.json.created, 0); assert.deepEqual(again.json.skipped.sort(), ["Atelier collectif", "Entretien individuel"]);
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM services WHERE name='Atelier collectif'").get().c, 1);
  // instance vide : appliqué directement
  const e = await boot(); const S2 = await e.session();
  const r = await e.api("POST", "/api/admin/templates/formation/apply", {}, S2);
  assert.equal(r.status, 200); assert.equal(r.json.created, 2);
  await e.stop();
});

test("n13 : intégrations : défauts, secrets masqués, audit, priorité de l'environnement", async () => {
  let r = await get("/api/admin/integrations");
  assert.equal(r.status, 200);
  assert.equal(r.json.webhooks.enabled, false); assert.equal(r.json.webhooks.effective, false); assert.equal(r.json.siem.effective, false); assert.equal(r.json.siem.secret_set, false);
  assert.equal(t.app.cfg.webhooks, false);
  r = await put("/api/admin/integrations", { webhooks: { enabled: true }, mcp: { enabled: false }, siem: { url: "https://siem.invalid/in", secret: "S3cret-siem" } });
  assert.equal(r.status, 200);
  assert.equal(r.json.webhooks.effective, true); assert.equal(r.json.mcp.effective, false); assert.equal(r.json.siem.secret_set, true);
  assert.ok(!JSON.stringify(r.json).includes("S3cret-siem"));
  assert.equal(t.app.cfg.webhooks, true); assert.equal(t.app.cfg.siem.url, "https://siem.invalid/in"); assert.equal(t.app.cfg.siem.secret, "S3cret-siem");
  // secret chiffré en base, absent des réglages lisibles
  assert.ok(!JSON.stringify(t.app.db.prepare("SELECT * FROM settings").all()).includes("S3cret-siem"));
  assert.ok(!JSON.stringify((await get("/api/admin/settings")).json).includes("S3cret-siem"));
  // champ vide = inchangé
  r = await put("/api/admin/integrations", { siem: { url: "https://siem.invalid/in", secret: "" } });
  assert.equal(t.app.cfg.siem.secret, "S3cret-siem");
  r = await put("/api/admin/integrations", { siem: { clear_secret: true } });
  assert.equal(r.json.siem.secret_set, false);
  // validation et route générique fermée
  assert.equal((await put("/api/admin/integrations", { siem: { url: "ftp://x" } })).status, 400);
  assert.equal((await put("/api/admin/integrations", { webhooks: { enabled: "oui" } })).status, 400);
  assert.equal((await put("/api/admin/settings", { webhooks_enabled: true })).status, 400);
  // audit sans valeur secrète
  const ev = t.app.audit.query({ action: "integrations.updated" });
  assert.ok(ev.length >= 3); assert.ok(!JSON.stringify(ev).includes("S3cret-siem")); assert.ok(!JSON.stringify(ev).includes("siem.invalid"));
  assert.ok(ev.some((e) => e.detail.changed.includes("siem_secret")));
  // variable d'environnement : prioritaire sur le réglage
  const prev = process.env.WEBHOOKS_ENABLED; process.env.WEBHOOKS_ENABLED = "false";
  const e = await boot(); const S2 = await e.session();
  try {
    await e.api("PUT", "/api/admin/integrations", { webhooks: { enabled: true } }, S2);
    const v = (await e.api("GET", "/api/admin/integrations", undefined, S2)).json;
    assert.equal(v.webhooks.enabled, true); assert.equal(v.webhooks.effective, false); assert.equal(v.webhooks.source, "env");
    assert.equal(e.app.cfg.webhooks, false);
  } finally { await e.stop(); if (prev === undefined) delete process.env.WEBHOOKS_ENABLED; else process.env.WEBHOOKS_ENABLED = prev; }
});
