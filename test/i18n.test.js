"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { boot, nextWeekday } = require("./helper");
const I = require("../src/i18n");

const placeholders = (s) => [...String(s).matchAll(/\{\{?\w+\}?\}/g)].map((m) => m[0]).sort().join(",");

test("dictionnaires : toutes les clés de fr existent dans les autres langues, avec les mêmes variables", () => {
  const fr = I.bundle("fr");
  for (const { code } of I.langs()) {
    const d = JSON.parse(fs.readFileSync(path.join(I.DIR, code + ".json"), "utf8"));
    for (const k of Object.keys(fr)) {
      assert.ok(k in d, `${code} : clé manquante ${k}`);
      assert.equal(placeholders(d[k]), placeholders(fr[k]), `${code} : variables différentes pour ${k}`);
    }
    for (const k of Object.keys(d)) assert.ok(k in fr, `${code} : clé inconnue de fr ${k}`);
    assert.ok(d._name && d._intl, `${code} : _name et _intl requis`);
  }
});

test("repli : langue inconnue -> fr, clé inconnue -> clé, variables substituées", () => {
  assert.equal(I.t("zz", "loc.onsite"), "Sur place");
  assert.equal(I.t("en", "loc.onsite"), "On site");
  assert.equal(I.t("en", "no.such.key"), "no.such.key");
  assert.equal(I.t("en", "err.answer_required", { label: "Why" }), "Answer required: Why");
  assert.equal(I.t("en", "err.answer_required"), "Answer required: {label}");
  assert.equal(I.normalize("EN-gb"), "en"); assert.equal(I.normalize("de"), null); assert.equal(I.normalize(undefined), null);
});

test("détection : Accept-Language pondéré, sinon langue par défaut", () => {
  assert.equal(I.negotiate("en-US,en;q=0.9,fr;q=0.8", "fr"), "en");
  assert.equal(I.negotiate("de-DE,fr;q=0.5,en;q=0.9", "fr"), "en");
  assert.equal(I.negotiate("de-DE,es;q=0.5", "fr"), "fr");
  assert.equal(I.negotiate("de", "en"), "en");
  assert.equal(I.negotiate("*", "en"), "en");
  assert.equal(I.negotiate("", undefined), "fr");
  assert.equal(I.negotiate("fr;q=0,en;q=0.1", "fr"), "en");
});

test("extensible : ajouter une langue = ajouter un fichier", () => {
  const f = path.join(I.DIR, "es.json");
  try {
    fs.writeFileSync(f, JSON.stringify({ _name: "Español", _intl: "es-ES", "loc.onsite": "En el sitio" }));
    I.load();
    assert.ok(I.supported("es")); assert.ok(I.langs().some((l) => l.code === "es"));
    assert.equal(I.t("es", "loc.onsite"), "En el sitio");
    assert.equal(I.t("es", "loc.phone"), "Par téléphone", "repli sur fr pour les clés absentes");
    assert.equal(I.negotiate("es-MX", "fr"), "es");
    assert.match(I.fmt("es", Date.UTC(2027, 0, 5, 12), "UTC", { weekday: "long", month: "long" }), /martes/);
  } finally { fs.rmSync(f, { force: true }); I.load(); }
  assert.ok(!I.supported("es"));
});

test("dates via Intl selon la langue", () => {
  const ms = Date.UTC(2027, 0, 4, 13, 30); // lundi
  assert.match(I.fmt("fr", ms, "Europe/Paris", { weekday: "long", month: "long" }), /lundi.*janvier|janvier.*lundi/);
  assert.match(I.fmt("en", ms, "Europe/Paris", { weekday: "long", month: "long" }), /Monday.*January|January.*Monday/);
});

let t, S, svc;
test.before(async () => {
  t = await boot();
  S = await t.session();
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000 }, S);
  await t.api("POST", "/api/admin/resources", { name: "Cabinet", availability: [1, 2, 3, 4, 5].map((d) => ({ weekday: d, start: "09:00", end: "17:00" })) }, S);
  svc = (await t.api("POST", "/api/admin/services", { name: "Séance", duration_min: 60, location: "onsite" }, S)).json;
});
test.after(async () => { await t.stop(); });

const outbox = (to) => t.app.db.prepare("SELECT * FROM outbox WHERE to_addr=? ORDER BY id").all(to);
const slotAt = async () => (await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${nextWeekday(2)}&days=14`)).json.slots[0].start;
async function book(email, extra = {}, headers = {}) {
  const { slotIndex, ...rest } = extra;
  const tk = (await t.api("GET", "/api/public/config")).json.ticket;
  return t.api("POST", "/api/public/bookings", { slug: svc.slug, start: await slotAt(), name: "Camille", email, ticket: tk, ...rest }, { headers });
}

test("migration : colonnes lang et client_tz", () => {
  const cols = t.app.db.prepare("PRAGMA table_info(bookings)").all().map((c) => c.name);
  assert.ok(cols.includes("lang") && cols.includes("client_tz"));
  assert.ok(t.app.db.prepare("PRAGMA table_info(outbox)").all().some((c) => c.name === "html"));
});

test("API /api/i18n : langue explicite, Accept-Language, défaut de l'établissement", async () => {
  let r = await t.api("GET", "/api/i18n?lang=en");
  assert.equal(r.json.lang, "en"); assert.equal(r.json.messages["loc.onsite"], "On site"); assert.ok(r.json.langs.length >= 2);
  r = await t.api("GET", "/api/i18n", undefined, { headers: { "accept-language": "en-GB,en;q=0.8" } });
  assert.equal(r.json.lang, "en");
  r = await t.api("GET", "/api/i18n?lang=zz", undefined, { headers: { "accept-language": "de" } });
  assert.equal(r.json.lang, "fr");
  assert.equal(r.json.messages["loc.onsite"], "Sur place");
});

test("config publique : vocabulaire et textes d'usine traduits ; réglage personnalisé conservé", async () => {
  let r = await t.api("GET", "/api/public/config", undefined, { headers: { "x-lang": "en" } });
  assert.equal(r.json.lang, "en"); assert.equal(r.json.vocab.appointment, "appointment"); assert.match(r.json.tagline, /Book an appointment/);
  r = await t.api("GET", "/api/public/config");
  assert.equal(r.json.vocab.appointment, "rendez-vous"); assert.match(r.json.tagline, /Prenez rendez-vous/);
  await t.api("PUT", "/api/admin/settings", { tagline: "Chez Léa, on vous attend." }, S);
  r = await t.api("GET", "/api/public/config", undefined, { headers: { "x-lang": "en" } });
  assert.equal(r.json.tagline, "Chez Léa, on vous attend.");
  await t.api("PUT", "/api/admin/settings", { tagline: "Prenez rendez-vous en ligne en quelques clics." }, S);
});

test("erreurs API visibles par le client : dans la langue de la requête", async () => {
  let r = await t.api("GET", "/api/public/services/nope/slots", undefined, { headers: { "x-lang": "en" } });
  assert.equal(r.status, 404); assert.equal(r.json.error, "Service not found.");
  r = await t.api("GET", "/api/public/services/nope/slots");
  assert.equal(r.json.error, "Service introuvable.");
  r = await t.api("GET", "/api/public/bookings/" + "x".repeat(30), undefined, { headers: { "accept-language": "en" } });
  assert.equal(r.json.error, "Appointment not found.");
  r = await t.api("GET", "/api/public/nothing", undefined, { headers: { "x-lang": "en" } });
  assert.equal(r.json.error, "Not found.");
  const tk = () => t.api("GET", "/api/public/config").then((x) => x.json.ticket);
  r = await t.api("POST", "/api/public/bookings", { slug: svc.slug, start: 1, name: "C", email: "a@b.co", ticket: await tk() }, { headers: { "x-lang": "en" } });
  assert.equal(r.status, 400); assert.equal(r.json.error, "Name required.");
  r = await t.api("POST", "/api/public/bookings", { slug: svc.slug, start: 1, name: "Camille", email: "a@b.co", ticket: await tk() }, { headers: { "x-lang": "en" } });
  assert.equal(r.status, 409); assert.equal(r.json.error, "This time slot is no longer available.");
});

test("langue de la réservation : enregistrée, utilisée pour le courriel ; inconnue -> défaut", async () => {
  let r = await book("en@example.org", { lang: "en", client_tz: "America/New_York" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(t.app.db.prepare("SELECT lang FROM bookings WHERE ref=?").get(r.json.ref).lang, "en");
  assert.equal(r.json.message, "Thank you, everything is booked.");
  const m = outbox("en@example.org")[0];
  assert.match(m.subject, /^Your appointment is confirmed — /);
  assert.match(m.body, /Hello Camille/); assert.match(m.body, /Duration: 60 min/); assert.match(m.body, /Your time \(America\/New York\)/);
  assert.match(m.body, /Cancel: http/); assert.match(m.html, /Add to calendar/); assert.match(m.html, /lang="en"/);
  assert.doesNotMatch(m.body, /Bonjour|Durée/);
  r = await book("fr@example.org", { lang: "zz", slotIndex: 1 });
  assert.equal(t.app.db.prepare("SELECT lang FROM bookings WHERE ref=?").get(r.json.ref).lang, "fr");
  const f = outbox("fr@example.org")[0];
  assert.match(f.subject, /^Confirmation de votre rendez-vous/); assert.match(f.body, /Durée : 60 min/); assert.match(f.body, /Annuler : http/);
  assert.doesNotMatch(f.body, /Your time|Hello/);
});

test("langue du navigateur sans champ lang : suit l'en-tête de la requête", async () => {
  const r = await book("hdr@example.org", { slotIndex: 2 }, { "accept-language": "en-US,en;q=0.9" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(t.app.db.prepare("SELECT lang FROM bookings WHERE ref=?").get(r.json.ref).lang, "en");
});

test("langue par défaut de l'établissement = réglage locale (en) ; réservation fr garde fr", async () => {
  let r = await t.api("PUT", "/api/admin/settings", { locale: "en" }, S);
  assert.equal(r.status, 200);
  assert.equal((await t.api("PUT", "/api/admin/settings", { locale: "xx" }, S)).status, 400);
  r = await t.api("GET", "/api/public/config", undefined, { headers: { "accept-language": "de" } });
  assert.equal(r.json.lang, "en"); assert.equal(r.json.vocab.appointment, "appointment");
  r = await book("def@example.org", { slotIndex: 3 }, { "accept-language": "de" });
  assert.equal(t.app.db.prepare("SELECT lang FROM bookings WHERE ref=?").get(r.json.ref).lang, "en");
  assert.match(outbox("def@example.org")[0].subject, /^Your appointment is confirmed/);
  r = await book("frres@example.org", { lang: "fr", slotIndex: 4 });
  assert.match(outbox("frres@example.org")[0].subject, /^Confirmation de votre rendez-vous/);
  await t.api("PUT", "/api/admin/settings", { locale: "fr" }, S);
});

test("fuseau du client : affiché dans le courriel seulement s'il diffère de celui de l'établissement", async () => {
  await book("tz1@example.org", { lang: "fr", client_tz: "Europe/Paris", slotIndex: 5 });
  assert.doesNotMatch(outbox("tz1@example.org")[0].body, /Votre heure/);
  const r = await book("tz2@example.org", { lang: "fr", client_tz: "Not/AZone", slotIndex: 6 });
  assert.equal(t.app.db.prepare("SELECT client_tz FROM bookings WHERE ref=?").get(r.json.ref).client_tz, null);
  await book("tz3@example.org", { lang: "fr", client_tz: "Asia/Tokyo", slotIndex: 7 });
  assert.match(outbox("tz3@example.org")[0].body, /Votre heure \(Asia\/Tokyo\)/);
});

test("annulation : courriel dans la langue de la réservation, pas celle de la requête", async () => {
  const r = await book("mv@example.org", { lang: "en", slotIndex: 8 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  await t.api("POST", `/api/public/bookings/${r.json.token}/cancel`, { reason: "Sick" }, { headers: { "x-lang": "fr" } });
  const c = outbox("mv@example.org").find((m) => m.kind === "cancellation");
  assert.match(c.subject, /^Appointment cancelled/); assert.match(c.body, /Reason: Sick/); assert.doesNotMatch(c.body, /annulé/);
});

test("plus de chaîne française en dur dans les parcours client (book.js, manage.js, common.js)", () => {
  for (const f of ["book.js", "manage.js", "common.js", "i18n.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", "public", f), "utf8");
    const lits = [...src.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2]);
    const bad = lits.filter((s) => /[éèêàùçôîâ]|\b(le|la|votre|vos|pour|une?)\b [a-z]/i.test(s) && !/^[\w./:#-]+$/.test(s));
    assert.deepEqual(bad, [], f + " : texte français en dur");
  }
});

test("fr.json et en.json ont exactement les mêmes clés", () => {
  const dir = path.join(__dirname, "..", "src", "locales");
  const fr = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, "fr.json"), "utf8"))).sort();
  const en = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, "en.json"), "utf8"))).sort();
  assert.deepEqual(fr.filter((k) => !en.includes(k)), [], "clés absentes de en.json");
  assert.deepEqual(en.filter((k) => !fr.includes(k)), [], "clés absentes de fr.json");
});
