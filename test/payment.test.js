"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { boot, nextWeekday } = require("./helper");
const I = require("../src/i18n");
const E = require("../src/emailtpl");

let t, S, monday, svc, plain, slotList;
const post = (url, body) => t.api("POST", url, body, S);
const setting = (o) => t.api("PUT", "/api/admin/settings", o, S);
const row = (id) => t.app.db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
const mails = (to, kind) => t.app.db.prepare("SELECT * FROM outbox WHERE to_addr=?" + (kind ? " AND kind=?" : "") + " ORDER BY id").all(...(kind ? [to, kind] : [to]));
const em = () => `p${Math.random().toString(36).slice(2, 9)}@example.org`;
const PAY = "https://pay.example.org/checkout/abc123";
let n = 0;
/** Réservation publique via l'API (comme le fait la page de réservation). */
async function publicBook(service, email = em(), extra = {}) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const start = slotList[n++ % slotList.length].start;
  const r = await t.api("POST", "/api/public/bookings", { slug: service.slug, start, name: "Client Test", email, ticket: cfg.ticket, ...extra });
  return { r, start, email };
}
const sweepAll = () => t.app.db.exec("UPDATE bookings SET status='cancelled'; DELETE FROM outbox; DELETE FROM waitlist");
const free = () => { sweepAll(); n = 0; };

test.before(async () => {
  t = await boot();
  S = await t.session();
  monday = nextWeekday(1);
  await setting({ booking_rate_per_hour: 1000, max_open_per_email: 100 });
  await post("/api/admin/resources", { name: "Cabinet", availability: [{ weekday: 1, start: "09:00", end: "13:00" }] });
  svc = (await post("/api/admin/services", { name: "Consultation", duration_min: 60, price_cents: 6000 })).json;
  plain = (await post("/api/admin/services", { name: "Sans paiement", duration_min: 60 })).json;
  slotList = t.app.slots.getSlots(svc, monday, 1, { ignoreNotice: true });
  assert.ok(slotList.length >= 4);
});
test.after(async () => { await t.stop(); });

test("https obligatoire pour le lien de paiement ; chaîne vide = pas de paiement ; acompte <= prix", async () => {
  for (const bad of ["http://pay.example.org/x", "javascript:alert(1)", "ftp://x.org/y", "https://a b.org", "pay.example.org"]) {
    const r = await t.api("PATCH", `/api/admin/services/${svc.id}`, { payment_url: bad }, S);
    assert.equal(r.status, 400, bad);
  }
  let r = await t.api("PATCH", `/api/admin/services/${svc.id}`, { payment_url: PAY, payment_note: "Réglez par carte.", deposit_cents: 2000 }, S);
  assert.equal(r.status, 200); assert.equal(r.json.payment_url, PAY); assert.equal(r.json.deposit_cents, 2000);
  r = await t.api("PATCH", `/api/admin/services/${svc.id}`, { deposit_cents: 6001 }, S);
  assert.equal(r.status, 400);
  r = await t.api("PATCH", `/api/admin/services/${plain.id}`, { payment_url: "" }, S);
  assert.equal(r.status, 200); assert.equal(r.json.payment_url, "");
});

test("désactivé par défaut : comportement strictement inchangé même avec un lien saisi", async () => {
  assert.equal(t.app.settings.get("payment_enabled"), false);
  assert.equal(t.app.settings.get("payment_expiry_min"), 60);
  free();
  const cfg = (await t.api("GET", "/api/public/config")).json;
  assert.equal(cfg.services.find((s) => s.slug === svc.slug).payment, null);
  const { r, email } = await publicBook(svc);
  assert.equal(r.status, 201);
  assert.equal(r.json.booking.status, "confirmed");
  assert.equal(r.json.booking.payment, null);
  const b = row(r.json.booking.ref ? t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(r.json.ref).id : 0);
  assert.equal(b.status, "confirmed"); assert.equal(b.payment_expires_at, null); assert.equal(b.token_enc, null);
  const m = mails(email);
  assert.equal(m.length, 1); assert.equal(m[0].kind, "confirmation"); assert.ok(m[0].ics);
  // l'ICS est téléchargeable, le webhook n'existe pas
  assert.equal((await t.api("GET", `/booking/${r.json.token}/ics`)).status, 200);
  assert.equal((await t.api("POST", "/api/public/payment/confirm", { ref: r.json.ref })).status, 404);
  // même avec un secret généré, tant que payment_enabled est faux le webhook reste fermé
  await post("/api/admin/payment/secret", {});
  assert.equal((await t.api("POST", "/api/public/payment/confirm", { ref: r.json.ref })).status, 404);
  await t.api("DELETE", "/api/admin/payment/secret", undefined, S);
  // le paiement n'expire jamais rien
  assert.deepEqual(t.app.payment.sweep(Date.now() + 99 * 864e5), { expired: 0 });
});

test("activé : réservation en attente de paiement, courriel avec lien, pas d'ICS, créneau retenu", async () => {
  free();
  assert.equal((await setting({ payment_enabled: true })).status, 200);
  const cfg = (await t.api("GET", "/api/public/config")).json;
  assert.deepEqual(cfg.services.find((s) => s.slug === svc.slug).payment, { deposit_cents: 2000 });
  assert.equal(cfg.services.find((s) => s.slug === svc.slug).payment_url, undefined, "le lien n'est pas public avant la réservation");
  assert.equal(cfg.services.find((s) => s.slug === plain.slug).payment, null);

  const { r, start, email } = await publicBook(svc);
  assert.equal(r.status, 201);
  const b = r.json.booking;
  assert.equal(b.status, "pending_payment");
  assert.equal(b.payment.url, PAY); assert.equal(b.payment.amount_cents, 2000); assert.equal(b.payment.is_deposit, true);
  assert.equal(b.payment.note, "Réglez par carte.");
  assert.ok(Math.abs(b.payment.expires_at - (Date.now() + 3600000)) < 60000, "délai par défaut 60 min");
  // courriel : « en attente de paiement », lien présent (texte + HTML), jamais de confirmation ni d'ICS
  const m = mails(email);
  assert.equal(m.length, 1); assert.equal(m[0].kind, "payment_pending"); assert.equal(m[0].ics, null);
  assert.match(m[0].body, /https:\/\/pay\.example\.org\/checkout\/abc123/);
  assert.match(m[0].body, /Réglez par carte\./);
  assert.match(m[0].html, /href="https:\/\/pay\.example\.org\/checkout\/abc123"/);
  assert.equal(mails(email, "confirmation").length, 0);
  // ICS refusé tant que non payé
  assert.equal((await t.api("GET", `/booking/${r.json.token}/ics`)).status, 409);
  // le créneau est retenu
  const left = t.app.slots.getSlots(svc, monday, 1, { ignoreNotice: true }).map((s) => s.start);
  assert.ok(!left.includes(start));
  // page de gestion : bloc de paiement tant que non payé, pas de visio
  const g = (await t.api("GET", `/api/public/bookings/${r.json.token}`)).json.booking;
  assert.equal(g.status, "pending_payment"); assert.equal(g.payment.url, PAY); assert.equal(g.can_modify, true); assert.equal(g.visio_url, "");
  // le lien (clair) n'est pas stocké ; le jeton est chiffré, retiré au paiement
  assert.ok(!JSON.stringify(row(t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(r.json.ref).id)).includes(r.json.token));
  // service sans lien : confirmé directement
  const p2 = await publicBook(plain);
  assert.equal(p2.r.json.booking.status, "confirmed");
  // réservation créée par l'administrateur : confirmée d'emblée
  const adm = await post("/api/admin/bookings", { serviceId: svc.id, start: slotList[3].start, name: "Au comptoir", email: em(), notify: false, force: true });
  assert.equal(adm.json.booking.status, "confirmed");
});

test("rappels non envoyés tant que non payé, puis envoyés après paiement ; confirmation + ICS au paiement", async () => {
  free();
  const { r, email } = await publicBook(svc);
  const id = t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(r.json.ref).id;
  const soon = Date.now() + 3 * 3600000;
  t.app.db.prepare("UPDATE bookings SET start_ts=?, end_ts=?, block_start=?, block_end=? WHERE id=?").run(soon, soon + 3600000, soon, soon + 3600000, id);
  t.app.mail.reminders();
  assert.equal(mails(email, "reminder").length, 0);
  // « Marquer comme payé » (admin)
  const p = await post(`/api/admin/bookings/${id}/paid`, {});
  assert.equal(p.status, 200); assert.equal(p.json.status, "confirmed"); assert.ok(p.json.paid_at);
  const c = mails(email, "confirmation");
  assert.equal(c.length, 1); assert.ok(c[0].ics); assert.match(c[0].body, /\/booking\//, "lien de gestion présent grâce au jeton conservé chiffré");
  assert.equal(row(id).token_enc, null); assert.equal(row(id).payment_expires_at, null);
  // idempotent : pas de second courriel
  const again = await post(`/api/admin/bookings/${id}/paid`, {});
  assert.equal(again.status, 200); assert.equal(mails(email, "confirmation").length, 1);
  // la page de gestion n'affiche plus de paiement et l'ICS est disponible
  const g = (await t.api("GET", `/api/public/bookings/${r.json.token}`)).json.booking;
  assert.equal(g.payment, null); assert.equal((await t.api("GET", `/booking/${r.json.token}/ics`)).status, 200);
  // 1 h 30 plus tard : la fenêtre du rappel de 2 h est ouverte et le paiement date d'avant
  const later = Date.now() + 90 * 60000;
  t.app.db.prepare("UPDATE bookings SET start_ts=?, end_ts=?, block_start=?, block_end=?, updated_at=? WHERE id=?").run(later, later + 3600000, later, later + 3600000, Date.now() - 3 * 3600000, id);
  t.app.mail.reminders();
  assert.ok(mails(email, "reminder").length >= 1);
  // le jeton du courriel est bien celui du client
  const tok = /\/booking\/([\w-]+)/.exec(c[0].body)[1];
  assert.equal(tok, r.json.token);
});

test("expiration : créneau libéré, liste d'attente prévenue (onFreed), 0 = jamais", async () => {
  free();
  await setting({ payment_expiry_min: 30, waitlist_enabled: true, waitlist_mode: "all" });
  // remplit tous les créneaux avec des réservations en attente
  const made = [];
  for (let i = 0; i < slotList.length; i++) made.push(await publicBook(svc));
  assert.ok(made.every((m) => m.r.status === 201 && m.r.json.booking.status === "pending_payment"), JSON.stringify(made.map((m) => m.r.json)));
  assert.equal(t.app.slots.getSlots(svc, monday, 1, { ignoreNotice: true }).length, 0);
  // une personne s'inscrit en liste d'attente ce jour-là
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const waiter = em();
  assert.equal((await t.api("POST", "/api/public/waitlist", { slug: svc.slug, date: monday, name: "Attente", email: waiter, ticket: cfg.ticket })).status, 201);
  // avant l'échéance : rien ne bouge
  assert.deepEqual(t.app.payment.sweep(Date.now() + 10 * 60000), { expired: 0 });
  // une réservation payée n'expire pas
  const keep = t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(made[0].r.json.ref).id;
  t.app.payment.markPaid({ actorType: "system" }, keep, { via: "admin" });
  const later = Date.now() + 31 * 60000;
  // créneau périmé mais pas encore balayé : déjà libre côté créneaux (pas de trou d'attente jusqu'à la minute suivante)
  const realNow = Date.now; Date.now = () => later;
  try { assert.equal(t.app.slots.getSlots(svc, monday, 1, { ignoreNotice: true }).length, slotList.length - 1); } finally { Date.now = realNow; }
  const out = t.app.payment.sweep(later);
  assert.equal(out.expired, slotList.length - 1);
  assert.equal(row(keep).status, "confirmed");
  const gone = t.app.db.prepare("SELECT * FROM bookings WHERE ref=?").get(made[1].r.json.ref);
  assert.equal(gone.status, "cancelled"); assert.match(gone.cancel_reason, /Paiement non reçu/); assert.equal(gone.token_enc, null);
  // le client est prévenu, sans annulation d'agenda (il n'avait aucune invitation)
  const cm = mails(made[1].email, "cancellation");
  assert.equal(cm.length, 1); assert.equal(cm[0].ics, null);
  // créneaux libres + liste d'attente prévenue
  assert.equal(t.app.slots.getSlots(svc, monday, 1, { ignoreNotice: true }).length, slotList.length - 1);
  assert.ok(mails(waiter, "waitlist").some((m) => /Place|place|libre|available/i.test(m.subject + m.body)), "la liste d'attente est prévenue");
  assert.equal(t.app.db.prepare("SELECT status FROM waitlist WHERE email=?").get(waiter).status, "offered");
  // second passage : rien à faire
  assert.deepEqual(t.app.payment.sweep(later), { expired: 0 });

  // 0 = jamais
  free();
  await setting({ payment_expiry_min: 0 });
  const z = await publicBook(svc);
  assert.equal(z.r.json.booking.payment.expires_at, null);
  assert.deepEqual(t.app.payment.sweep(Date.now() + 365 * 864e5), { expired: 0 });
  assert.equal(t.app.db.prepare("SELECT status FROM bookings WHERE ref=?").get(z.r.json.ref).status, "pending_payment");
  await setting({ payment_expiry_min: 60 });
});

test("annulation et déplacement d'une réservation en attente (client) : pas d'ICS, statut conservé", async () => {
  free();
  const a = await publicBook(svc);
  const tok = a.r.json.token, id = t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(a.r.json.ref).id;
  t.app.db.exec("DELETE FROM outbox");
  const target = slotList[slotList.length - 1].start;
  const mv = await t.api("POST", `/api/public/bookings/${tok}/move`, { start: target });
  assert.equal(mv.status, 200); assert.equal(mv.json.booking.status, "pending_payment"); assert.equal(mv.json.booking.start, target);
  const mm = mails(a.email, "moved");
  assert.equal(mm.length, 1); assert.equal(mm[0].ics, null); assert.doesNotMatch(mm[0].body, /\/ics/);
  const cn = await t.api("POST", `/api/public/bookings/${tok}/cancel`, {});
  assert.equal(cn.status, 200); assert.equal(cn.json.booking.status, "cancelled");
  assert.equal(mails(a.email, "cancellation")[0].ics, null);
  assert.equal(row(id).token_enc, null);
  // un créneau annulé est libre ; payer une réservation annulée est refusé
  assert.equal((await post(`/api/admin/bookings/${id}/paid`, {})).status, 409);
});

test("webhook : désactivé sans secret ; HMAC valide / invalide / rejeu / horodatage périmé / débit limité", async () => {
  free();
  await setting({ payment_enabled: true });
  const mk = async () => { const x = await publicBook(svc); return x.r.json.ref; };
  const send = (body, { secret, ts = String(Math.floor(Date.now() / 1000)), sig, raw } = {}) => {
    const text = raw ?? JSON.stringify(body);
    const s = sig ?? crypto.createHmac("sha256", secret).update(`${ts}.${text}`).digest("hex");
    return fetch(t.base + "/api/public/payment/confirm", { method: "POST", headers: { "content-type": "application/json", "x-payment-timestamp": ts, "x-payment-signature": s }, body: text });
  };
  const ref = await mk();
  // sans secret : 404, rien ne se passe
  assert.equal((await send({ ref }, { secret: "x" })).status, 404);
  assert.equal(t.app.payment.webhookEnabled(), false);
  // génération (une seule fois affiché, jamais relu)
  const g = await post("/api/admin/payment/secret", {});
  assert.equal(g.status, 200); assert.match(g.json.secret, /^whsec_/);
  const secret = g.json.secret;
  assert.equal(g.json.webhook.active, true);
  const st = (await t.api("GET", "/api/admin/payment", undefined, S)).json;
  assert.equal(st.webhook.configured, true); assert.ok(!JSON.stringify(st).includes(secret));
  assert.ok(!JSON.stringify((await t.api("GET", "/api/admin/settings", undefined, S)).json).includes(secret));
  assert.ok(!JSON.stringify(t.app.db.prepare("SELECT * FROM settings").all()).includes(secret), "secret stocké chiffré");
  // signature invalide / corps altéré / mauvais secret : 401 et rien n'est payé
  assert.equal((await send({ ref }, { secret: "whsec_autre" })).status, 401);
  assert.equal((await send({ ref }, { sig: "00".repeat(32) })).status, 401);
  assert.equal((await send({ ref }, { sig: "zz" })).status, 401);
  const ts0 = String(Math.floor(Date.now() / 1000));
  const goodSigForOther = crypto.createHmac("sha256", secret).update(`${ts0}.${JSON.stringify({ ref: "AAAAAAAA" })}`).digest("hex");
  assert.equal((await send({ ref }, { ts: ts0, sig: goodSigForOther })).status, 401, "signature d'un autre corps");
  const tooOld = String(Math.floor(Date.now() / 1000) - 600);
  assert.equal((await send({ ref }, { secret, ts: tooOld })).status, 401, "horodatage périmé");
  assert.equal((await send({ ref }, { secret, ts: "abc" })).status, 401);
  assert.equal(t.app.db.prepare("SELECT status FROM bookings WHERE ref=?").get(ref).status, "pending_payment");
  // valide : payé, confirmation envoyée
  const ok = await send({ ref }, { secret, ts: ts0 });
  assert.equal(ok.status, 200); const j = await ok.json();
  assert.equal(j.status, "confirmed"); assert.equal(j.already, false);
  assert.equal(t.app.db.prepare("SELECT status FROM bookings WHERE ref=?").get(ref).status, "confirmed");
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM outbox WHERE kind='confirmation' AND ics IS NOT NULL").get().c >= 1, true);
  // rejeu exact (même signature) : refusé
  assert.equal((await send({ ref }, { secret, ts: ts0 })).status, 401);
  // nouvelle signature sur une réservation déjà payée : idempotent, sans second courriel
  const before = t.app.db.prepare("SELECT COUNT(*) c FROM outbox WHERE kind='confirmation'").get().c;
  const again = await send({ ref }, { secret, ts: String(Math.floor(Date.now() / 1000) + 1) });
  assert.equal(again.status, 200); assert.equal((await again.json()).already, true);
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM outbox WHERE kind='confirmation'").get().c, before);
  // référence inconnue (signature valide)
  assert.equal((await send({ ref: "ZZZZZZZZ" }, { secret })).status, 404);
  // réservation annulée : 409
  const ref2 = await mk(); t.app.bookings.cancel({ actorType: "system" }, t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(ref2).id, "", { notify: false });
  assert.equal((await send({ ref: ref2 }, { secret })).status, 409);
  // régénération : l'ancien secret cesse de fonctionner
  const g2 = await post("/api/admin/payment/secret", {});
  const ref3 = await mk();
  assert.equal((await send({ ref: ref3 }, { secret })).status, 401);
  assert.equal((await send({ ref: ref3 }, { secret: g2.json.secret })).status, 200);
  // limitation de débit : au-delà de 30 appels/min/IP
  t.app.limiter.clear("pay:ip:127.0.0.1"); t.app.limiter.clear("pay:ip:::1");
  let last;
  for (let i = 0; i < 40; i++) { last = await send({ ref }, { secret: "whsec_nope", ts: String(1000 + i) }); if (last.status === 429) break; }
  assert.equal(last.status, 429); assert.ok(last.headers.get("retry-after"));
  // désactivation du webhook : 404
  await t.api("DELETE", "/api/admin/payment/secret", undefined, S);
  t.app.limiter.clear("pay:ip:127.0.0.1"); t.app.limiter.clear("pay:ip:::1"); t.app.limiter.clear("pay:all");
  assert.equal((await send({ ref }, { secret: g2.json.secret })).status, 404);
});

test("verify(): comparaison à temps constant, tolérance et anti-rejeu en unité", () => {
  const sec = t.app.payment.generateSecret();
  const body = Buffer.from('{"ref":"ABCDEFGH"}'), now = 1_800_000_000_000, ts = String(now / 1000);
  const sig = t.app.payment.sign(sec, ts, body);
  assert.equal(t.app.payment.verify({ signature: sig, timestamp: ts, body, now }), true);
  assert.throws(() => t.app.payment.verify({ signature: sig, timestamp: ts, body, now }), { status: 401 }); // rejeu
  const ts2 = String(now / 1000 + 1), sig2 = t.app.payment.sign(sec, ts2, body);
  assert.throws(() => t.app.payment.verify({ signature: sig2, timestamp: ts2, body, now: now + 6 * 60000 }), { status: 401 }); // trop vieux
  assert.equal(t.app.payment.verify({ signature: "sha256=" + sig2.toUpperCase(), timestamp: ts2, body, now: now + 1000 }), true);
  assert.throws(() => t.app.payment.verify({ signature: sig2, timestamp: ts2, body: Buffer.from('{"ref":"X"}'), now: now + 1000 }), { status: 401 });
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "payment.js"), "utf8");
  assert.match(src, /timingSafeEqual/);
  t.app.payment.revokeSecret();
});

test("RGPD : réservation en attente = rendez-vous à venir (effacement refusé), export sans jeton, anonymisation", async () => {
  free();
  await setting({ payment_enabled: true });
  const x = await publicBook(svc);
  const id = t.app.db.prepare("SELECT id FROM bookings WHERE ref=?").get(x.r.json.ref).id;
  assert.ok(row(id).token_enc);
  assert.throws(() => t.app.rgpd.erase({ actorType: "system" }, x.email, { mode: "anonymize" }), { status: 409 });
  const exp = t.app.rgpd.exportPerson(x.email);
  assert.equal(exp.bookings[0].status, "pending_payment"); assert.ok(exp.bookings[0].payment_expires_at);
  assert.ok(!JSON.stringify(exp).includes("token_enc"));
  assert.ok(!JSON.stringify(exp.bookings).includes(x.r.json.token));
  t.app.bookings.cancel({ actorType: "system" }, id, "", { notify: false });
  t.app.rgpd.erase({ actorType: "system" }, x.email, { mode: "anonymize" });
  const a = row(id); assert.equal(a.email, ""); assert.equal(a.token_enc, null);
  // courriels (y compris le lien de paiement) supprimés avec la personne
  assert.equal(mails(x.email).length, 0);
});

test("MCP : champs de paiement exposés en lecture (service, réservation)", async () => {
  free();
  const tk = await post("/api/admin/tokens", { name: "mcp", scopes: ["read"] });
  assert.ok(tk.status === 200 || tk.status === 201, "jeton créé : " + tk.status + tk.text);
  const rpc = (name, args) => t.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} } }, { token: tk.json.token });
  const sv = JSON.parse((await rpc("list_services")).json.result.content[0].text).find((s) => s.id === svc.id);
  assert.equal(sv.has_payment_link, 1); assert.equal(sv.deposit_cents, 2000); assert.ok(!("payment_url" in sv));
  const x = await publicBook(svc);
  const l = JSON.parse((await rpc("list_bookings", { status: "pending_payment" })).json.result.content[0].text);
  assert.ok(l.some((b) => b.ref === x.r.json.ref && b.payment_expires_at && b.status === "pending_payment"));
});

test("modèle de courriel « payment_pending » : types, jetons et parité fr/en", () => {
  assert.ok(E.TYPES.includes("payment_pending"));
  for (const tok of ["payment_url", "payment_amount", "payment_note", "payment_deadline"]) assert.ok(E.TOKENS.includes(tok));
  assert.throws(() => E.validateField("Objet {{payment_url}}", "subject")); // pas de lien dans l'objet
  const langs = I.langs().map((l) => l.code);
  assert.ok(langs.includes("fr") && langs.includes("en"));
  const keys = ["mail.payment_pending.subject", "mail.payment_pending.body", "mail.type.payment_pending", "mail.action.pay", "mail.pay.deadline", "status.pending_payment",
    "pay.default_note", "pay.expired_reason", "pay.kind_deposit", "pay.kind_full", "pay.title", "pay.button", "pay.amount", "pay.deadline", "pay.deadline_passed", "pay.pending_info", "pay.paid", "pay.email_sent", "done.pending_title",
    "err.pay_signature", "err.pay_url_https", "err.pay_deposit_gt_price", "err.payment_pending", "err.payment_not_pending", "err.ics_unpaid"];
  const ph = (s) => [...String(s).matchAll(/\{\{?\w+\}?\}/g)].map((m) => m[0]).sort().join(",");
  for (const k of keys) {
    const d = {}; for (const c of langs) { d[c] = JSON.parse(fs.readFileSync(path.join(I.DIR, c + ".json"), "utf8")); assert.ok(k in d[c], `${c}: ${k} manquante`); }
    assert.equal(ph(d.en[k]), ph(d.fr[k]), k);
  }
  assert.notEqual(I.t("fr", "mail.payment_pending.subject"), I.t("en", "mail.payment_pending.subject"));
  // rendu réel dans les deux langues : pas de jeton résiduel, lien du bouton Payer présent
  for (const lang of ["fr", "en"]) {
    const b = { name: "A", email: "a@example.org", lang, start: Date.now() + 864e5, end: Date.now() + 864e5 + 36e5, ref: "ABCD2345", visio_url: "", seats: 1, client_tz: null, service: { id: svc.id, name: "S", duration_min: 60, location: "onsite", location_detail: "" } };
    const m = t.app.mail.compose("payment_pending", b, { lang, token: "tok-0123456789-0123456789", extra: { payment_url: PAY, payment_amount: "20,00 €", payment_note: "x", payment_deadline: "" } });
    assert.doesNotMatch(m.text + m.html, /\{\{/);
    assert.match(m.html, /href="https:\/\/pay\.example\.org\/checkout\/abc123"/);
    assert.match(m.text, /pay\.example\.org/);
  }
});
