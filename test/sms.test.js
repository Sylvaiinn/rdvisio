"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");
const I = require("../src/i18n");
const E = require("../src/emailtpl");
const { normalizePhone } = require("../src/sms");

const GW = "https://203.0.113.10/hook"; // adresse publique de documentation : la garde SSRF l'accepte, fetch est simulé
const SECRET = "s3cret-signing-value";
let t, S, service, calls = [], realFetch, reply = () => 200, n = 0;
const db = () => t.app.db;
const put = (o) => t.api("PUT", "/api/admin/settings", o, S);
const cfgPut = (o) => t.api("PUT", "/api/admin/sms/config", o, S);
const count = (sql, ...p) => Number(db().prepare(sql).get(...p).c);

test.before(async () => {
  realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    if (!String(url).startsWith("https://203.0.113.10/")) return realFetch(url, opts);
    calls.push({ url: String(url), headers: opts.headers, body: opts.body });
    return new Response("ok", { status: reply() });
  };
  t = await boot();
  S = await t.session();
  await t.api("POST", "/api/admin/resources", { name: "Cabinet", availability: [1, 2, 3, 4, 5].map((d) => ({ weekday: d, start: "09:00", end: "17:00" })) }, S);
  service = (await t.api("POST", "/api/admin/services", { name: "Séance", duration_min: 30 }, S)).json;
});
test.after(async () => { global.fetch = realFetch; await t.stop(); });

const day = U.parseDate(nextWeekday(2, 4));
/** Crée une réservation (créneau suivant à chaque appel). */
function book(over = {}, opts = {}) {
  const start = U.zonedToUtc(day.y, day.m, day.d, 9, 0, "Europe/Paris") + (n++) * 30 * 60000;
  return t.app.bookings.create({ actorType: "public" }, { serviceId: service.id, start, name: "Camille Martin", email: `c${n}@example.org`, phone: "+33 6 12 34 56 78", lang: "fr", ...over }, { force: true, ...opts });
}
const sent = async () => { calls = []; return t.app.sms.deliver(); };
const ready = async () => { assert.equal((await put({ sms_enabled: true })).status, 200); assert.equal((await cfgPut({ url: GW, secret: SECRET })).status, 200); };
const reset = () => { db().exec("DELETE FROM sms_queue"); calls = []; reply = () => 200; };

test("désactivé par défaut : aucune file, aucun appel, consentement non retenu", async () => {
  assert.equal((await t.api("GET", "/api/admin/settings", undefined, S)).json.settings.sms_enabled, false);
  assert.equal((await t.api("GET", "/api/public/config")).json.sms, false);
  const r = book({ smsConsent: true });
  assert.equal(r.booking.sms_consent, false);
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue"), 0);
  assert.equal(await sent(), 0); assert.equal(calls.length, 0);
  await cfgPut({ url: GW }); // configuré mais option off : rien
  assert.equal(t.app.sms.notify("confirmation", { ...r.booking, sms_consent: true }), false);
  assert.equal(await sent(), 0); assert.equal(calls.length, 0);
});

test("configuration : https obligatoire, SSRF refusée, secret chiffré et jamais renvoyé, audit sans secret", async () => {
  for (const url of ["http://203.0.113.10/hook", "ftp://203.0.113.10/x", "https://127.0.0.1/hook", "https://10.1.2.3/hook", "https://192.168.0.5/", "https://169.254.169.254/latest", "https://[::1]/x", "https://localhost/x", "https://u:p@203.0.113.10/x", "pas une url"]) {
    assert.equal((await cfgPut({ url })).status, 400, url);
  }
  assert.equal((await cfgPut({ url: GW, secret: "court" })).status, 400);
  const r = await cfgPut({ url: GW, secret: SECRET });
  assert.deepEqual(r.json, { url: GW, secret_set: true });
  for (const p of ["/api/admin/sms", "/api/admin/settings"]) assert.ok(!(await t.api("GET", p, undefined, S)).text.includes(SECRET), p);
  assert.ok(!JSON.stringify(db().prepare("SELECT * FROM settings").all()).includes(SECRET), "secret en clair en base");
  const aud = JSON.stringify(db().prepare("SELECT * FROM audit WHERE action LIKE 'sms.%'").all());
  assert.ok(aud.includes("sms.config") && !aud.includes(SECRET));
  assert.equal((await cfgPut({ url: GW + "2" })).json.secret_set, true, "changer l'URL conserve le secret");
  await cfgPut({ url: GW });
  assert.equal((await cfgPut({ clear_secret: true })).json.secret_set, false);
  assert.equal((await cfgPut({ secret: SECRET })).json.secret_set, true);
  const tok = (await t.api("POST", "/api/admin/tokens", { name: "ci", scopes: ["read", "write", "admin"] }, S)).json.token;
  assert.equal((await t.api("PUT", "/api/admin/sms/config", { url: GW }, { token: tok })).status, 403);
});

test("activation journalisée ; case de consentement exposée seulement si activé", async () => {
  await ready();
  assert.equal((await t.api("GET", "/api/public/config")).json.sms, true);
  assert.ok(count("SELECT COUNT(*) c FROM audit WHERE action='sms.enabled'") >= 1);
  assert.match(fs.readFileSync(path.join(__dirname, "../public/book.js"), "utf8"), /CFG\.sms \? h\("label"[^]*sms_consent/);
});

test("consentement ET numéro valide requis ; refus propre sinon", async () => {
  reset();
  assert.equal(book({ smsConsent: false }).booking.sms_consent, false);
  assert.equal(book({}).booking.sms_consent, false);
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue"), 0, "sans consentement : rien");
  for (const phone of ["", "0612345678", "abc", "+33"]) assert.throws(() => book({ smsConsent: true, phone }), (e) => e.status === 400 && e.key === "err.sms_phone", phone);
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue"), 0);
  assert.ok(book({ phone: "0612345678" }).booking.id, "téléphone invalide sans consentement : réservable");
  const ok = book({ smsConsent: true });
  assert.equal(ok.booking.sms_consent, true);
  assert.equal(db().prepare("SELECT sms_consent FROM bookings WHERE id=?").get(ok.booking.id).sms_consent, 1);
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue WHERE ref=?", ok.booking.ref), 1);
  db().prepare("UPDATE bookings SET sms_consent=0 WHERE id=?").run(ok.booking.id); // consentement retiré
  const before = count("SELECT COUNT(*) c FROM sms_queue");
  t.app.bookings.cancel({ actorType: "system" }, ok.booking.id);
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue"), before);
});

test("API publique : case cochée sans numéro valide -> 400 ; avec -> enregistré", async () => {
  reset();
  const first = (await t.api("GET", "/api/public/config")).json.services[0].slug;
  const slots = (await t.api("GET", `/api/public/services/${first}/slots?from=${nextWeekday(3, 4)}&days=1`)).json.slots;
  const post = async (i, extra) => { const c = (await t.api("GET", "/api/public/config")).json; return t.api("POST", "/api/public/bookings", { slug: c.services[0].slug, start: slots[i].start, name: "Léa Durand", email: `lea${i}@example.org`, ticket: c.ticket, lang: "en", ...extra }); };
  let r = await post(0, { phone: "06 12 34 56 78", sms_consent: true });
  assert.equal(r.status, 400); assert.match(r.json.error, /international/);
  r = await post(0, { phone: "+44 7700 900123", sms_consent: true });
  assert.equal(r.status, 201, r.text);
  assert.equal(db().prepare("SELECT sms_consent FROM bookings WHERE ref=?").get(r.json.ref).sms_consent, 1);
  r = await post(1, { phone: "+44 7700 900123", sms_consent: "true" }); // seul le booléen vrai compte
  assert.equal(r.status, 201); assert.equal(db().prepare("SELECT sms_consent FROM bookings WHERE ref=?").get(r.json.ref).sms_consent, 0);
});

test("envoi : corps JSON fixe, signature HMAC-SHA256, journal sans numéro ni texte", async () => {
  reset();
  const b = book({ smsConsent: true, phone: "+33 6 12 34 56 78", name: "Zoé Pascal" });
  const pend = db().prepare("SELECT * FROM sms_queue WHERE ref=?").get(b.booking.ref);
  assert.ok(pend.payload_enc && !pend.payload_enc.includes("33612345678"), "charge utile chiffrée en file");
  assert.equal(await sent(), 1);
  assert.equal(calls.length, 1);
  const c = calls[0], body = JSON.parse(c.body);
  assert.equal(c.url, GW);
  assert.deepEqual(Object.keys(body).sort(), ["booking_ref", "event", "lang", "text", "to"]);
  assert.equal(body.to, "+33612345678"); assert.equal(body.event, "confirmation"); assert.equal(body.lang, "fr"); assert.equal(body.booking_ref, b.booking.ref);
  assert.ok(body.text.includes(b.booking.ref) && body.text.length <= 320);
  const ts = c.headers["x-rdv-timestamp"];
  assert.equal(c.headers["x-rdv-signature"], "sha256=" + crypto.createHmac("sha256", SECRET).update(`${ts}.${c.body}`).digest("hex"));
  const row = db().prepare("SELECT * FROM sms_queue WHERE ref=?").get(b.booking.ref);
  assert.equal(row.status, "ok"); assert.equal(row.payload_enc, null);
  const dump = JSON.stringify(row) + JSON.stringify(db().prepare("SELECT * FROM audit").all()) + JSON.stringify((await t.api("GET", "/api/admin/sms", undefined, S)).json.queue);
  assert.ok(!dump.includes("612345678") && !dump.includes(body.text), "numéro ou texte dans le journal");
});

test("sans secret : pas d'en-tête de signature", async () => {
  reset(); await cfgPut({ clear_secret: true });
  book({ smsConsent: true }); await sent();
  assert.equal(calls.length, 1); assert.equal(calls[0].headers["x-rdv-signature"], undefined);
  await cfgPut({ secret: SECRET });
});

test("annulation, déplacement, rappel : chacun son événement ; notify=false respecté", async () => {
  reset();
  const b = book({ smsConsent: true });
  t.app.bookings.move({ actorType: "system" }, b.booking.id, U.zonedToUtc(day.y, day.m, day.d, 15, 0, "Europe/Paris"), { force: true, token: b.token });
  t.app.bookings.cancel({ actorType: "system" }, b.booking.id);
  t.app.sms.notify("reminder", t.app.bookings.getById(b.booking.id));
  const ev = db().prepare("SELECT event FROM sms_queue WHERE ref=? ORDER BY id").all(b.booking.ref).map((r) => r.event);
  assert.deepEqual(ev, ["confirmation", "moved", "cancellation", "reminder"]);
  await sent();
  assert.deepEqual(calls.map((c) => JSON.parse(c.body).event), ev);
  reset();
  const q = book({ smsConsent: true }); db().exec("DELETE FROM sms_queue");
  t.app.bookings.cancel({ actorType: "system" }, q.booking.id, "", { notify: false });
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue"), 0);
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue WHERE ref=?", book({ smsConsent: true }, { notify: false }).booking.ref), 0);
});

test("reprises limitées comme les webhooks : 5 essais puis abandon, charge utile effacée", async () => {
  reset(); reply = () => 500;
  const b = book({ smsConsent: true });
  for (let i = 1; i <= 7; i++) { db().exec("UPDATE sms_queue SET next_at=0"); await t.app.sms.deliver(); }
  const row = db().prepare("SELECT * FROM sms_queue WHERE ref=?").get(b.booking.ref);
  assert.equal(row.status, "failed"); assert.equal(row.attempts, 5); assert.equal(row.http_code, 500); assert.equal(row.payload_enc, null);
  assert.equal(calls.length, 5);
  reply = () => 200;
});

test("modèles : liste blanche de jetons, 320 caractères, valeurs jamais évaluées", async () => {
  const tpl = (text, o = {}) => t.api("PUT", "/api/admin/sms/template", { type: "confirmation", lang: "fr", text, ...o }, S);
  assert.equal((await tpl("Bonjour {{inconnu}}")).status, 400);
  assert.equal((await tpl("Bonjour {{ref")).status, 400);
  assert.equal((await tpl("x".repeat(321))).status, 400);
  assert.equal((await tpl("x".repeat(320))).status, 200);
  assert.equal((await t.api("PUT", "/api/admin/sms/template", { type: "closure", lang: "fr", text: "x" }, S)).status, 400);
  assert.equal((await t.api("PUT", "/api/admin/sms/template", { type: "moved", lang: "zz", text: "x" }, S)).status, 400);
  assert.equal((await tpl("{{client_name}} ${process.env.HOME} {{ref}}")).status, 200);
  reset();
  const b = book({ smsConsent: true, name: "{{ref}} ${1+1} <b>" });
  await sent();
  assert.equal(JSON.parse(calls[0].body).text, `{{ref}} \${1+1} <b> \${process.env.HOME} ${b.booking.ref}`);
  await tpl("{{client_name}}{{client_name}}{{client_name}}"); // 3 × 120 = 360 > 320 : le message est borné
  reset(); book({ smsConsent: true, name: "N".repeat(120) }); await sent();
  assert.equal(Array.from(JSON.parse(calls[0].body).text).length, 320);
  assert.equal((await tpl("", { reset: true })).status, 200);
  const a = await t.api("GET", "/api/admin/sms", undefined, S);
  assert.equal(a.json.templates.confirmation.fr.custom, false); assert.equal(a.json.max_len, 320);
  const p = await t.api("POST", "/api/admin/sms/preview", { type: "reminder", lang: "en", text: "{{brand}} {{date_time}} {{ref}}" }, S);
  assert.equal(p.status, 200); assert.ok(p.json.length <= 320 && p.json.text.includes("AB3CD4EF"));
  assert.ok(db().prepare("SELECT 1 FROM audit WHERE action='sms.template'").get());
});

test("envoi de test : numéro validé, appel simulé, audit sans numéro, refusé si désactivé", async () => {
  reset();
  assert.equal((await t.api("POST", "/api/admin/sms/test", { to: "0612345678", type: "confirmation", lang: "fr" }, S)).status, 400);
  const r = await t.api("POST", "/api/admin/sms/test", { to: "+49 170 1234567", type: "reminder", lang: "en" }, S);
  assert.equal(r.status, 200); assert.equal(r.json.ok, true);
  const b = JSON.parse(calls[0].body);
  assert.equal(b.to, "+491701234567"); assert.equal(b.event, "test"); assert.equal(b.booking_ref, "TEST"); assert.equal(b.lang, "en");
  assert.ok(!JSON.stringify(db().prepare("SELECT * FROM audit WHERE action='sms.test'").all()).includes("1701234567"));
  reply = () => 502;
  assert.equal((await t.api("POST", "/api/admin/sms/test", { to: "+491701234567", type: "moved", lang: "fr" }, S)).json.ok, false);
  reply = () => 200;
  await put({ sms_enabled: false }); calls = [];
  assert.equal((await t.api("POST", "/api/admin/sms/test", { to: "+491701234567", type: "moved", lang: "fr" }, S)).status, 409);
  assert.equal(calls.length, 0);
  await put({ sms_enabled: true });
});

test("RGPD : anonymisation, effacement et purge retirent consentement, numéro et file", async () => {
  reset();
  const a = book({ smsConsent: true, email: "gdpr@example.org" });
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue WHERE ref=?", a.booking.ref), 1);
  t.app.bookings.cancel({ actorType: "system" }, a.booking.id, "", { notify: false });
  db().exec("UPDATE bookings SET status='cancelled' WHERE status='cancelled'");
  assert.equal(t.app.rgpd.erase({ actorType: "system" }, "gdpr@example.org", { mode: "anonymize" }).bookings, 1);
  assert.deepEqual({ ...db().prepare("SELECT phone,sms_consent FROM bookings WHERE id=?").get(a.booking.id) }, { phone: "", sms_consent: 0 });
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue WHERE ref=?", a.booking.ref), 0);
  const b = book({ smsConsent: true, email: "old@example.org" });
  db().prepare("UPDATE bookings SET status='done', end_ts=?, start_ts=? WHERE id=?").run(Date.now() - 200 * 864e5, Date.now() - 200 * 864e5 - 1800000, b.booking.id);
  await put({ rgpd_purge_days: 90, rgpd_anonymize: true });
  t.app.rgpd.purge();
  assert.deepEqual({ ...db().prepare("SELECT phone,sms_consent FROM bookings WHERE id=?").get(b.booking.id) }, { phone: "", sms_consent: 0 });
  assert.equal(count("SELECT COUNT(*) c FROM sms_queue WHERE ref=?", b.booking.ref), 0);
  await put({ rgpd_purge_days: 0, rgpd_anonymize: false });
});

test("E.164 simple", () => {
  assert.equal(normalizePhone("+33 6 12 34 56 78"), "+33612345678");
  assert.equal(normalizePhone("0033 6.12.34.56.78"), "+33612345678");
  assert.equal(normalizePhone("+1 (415) 555-2671"), "+14155552671");
  for (const bad of ["0612345678", "+0612345678", "+33", "+1234567", "+1234567890123456", "", "+33 6 12; DROP", null, undefined, 612345678]) assert.equal(normalizePhone(bad), null, String(bad));
});

test("parité i18n : consentement, textes d'usine et clés d'admin dans chaque langue", () => {
  const fr = I.bundle("fr"), keys = Object.keys(fr).filter((k) => /^(sms\.|form\.sms_|err\.sms_)/.test(k));
  assert.ok(keys.length >= 30);
  const ph = (s) => [...String(s).matchAll(/\{\{?\w+\}?\}/g)].map((m) => m[0]).sort().join(",");
  for (const { code } of I.langs()) {
    const d = JSON.parse(fs.readFileSync(path.join(I.DIR, code + ".json"), "utf8"));
    for (const k of keys) { assert.ok(d[k] && d[k].trim(), `${code} : ${k}`); assert.equal(ph(d[k]), ph(fr[k]), `${code} : variables de ${k}`); }
    for (const type of ["confirmation", "reminder", "cancellation", "moved"]) {
      const text = d["sms.tpl." + type];
      assert.doesNotThrow(() => E.normalizeField(text, "sms"), `${code} ${type}`);
    }
  }
  assert.notEqual(I.t("fr", "form.sms_consent"), I.t("en", "form.sms_consent"));
});

test("aucun fournisseur nommé dans le code", () => {
  const src = ["src/sms.js", "public/admin-sms.js", "src/locales/fr.json", "src/locales/en.json"].map((f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")).join("\n").toLowerCase();
  for (const name of ["twilio", "vonage", "nexmo", "messagebird", "plivo", "clicksend", "sinch", "smsapi"]) assert.ok(!src.includes(name), name);
});
