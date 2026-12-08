"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, nextWeekday } = require("./helper");
const E = require("../src/emailtpl");
const smtp = require("../src/smtp");
const U = require("../src/util");

const rejects = (fn, status = 400) => assert.throws(fn, (e) => e instanceof U.HttpError && e.status === status);

test("jetons : liste blanche, inconnu / mal formé refusé", () => {
  assert.equal(E.validateField("Bonjour {{client_name}}, {{ date }} à {{time}}", "body"), "Bonjour {{client_name}}, {{ date }} à {{time}}");
  rejects(() => E.validateField("Bonjour {{client_nam}}", "body"));
  rejects(() => E.validateField("{{constructor}}", "body"));
  rejects(() => E.validateField("{{__proto__}}", "body"));
  rejects(() => E.validateField("{{CLIENT_NAME}}", "body"));
  rejects(() => E.validateField("{{ a b }}", "body"));
  rejects(() => E.validateField("{{client_name", "body"));
  rejects(() => E.validateField("client_name}}", "body"));
  rejects(() => E.validateField("{{}}", "body"));
  rejects(() => E.validateField("${process.exit()} {{ 7*7 }}", "body"));
  rejects(() => E.validateField("{{details}}", "subject")); // multi-ligne / liens interdits dans l'objet
  rejects(() => E.validateField("x".repeat(5001), "body"));
  assert.throws(() => E.validateField("{{nope}}", "body"), (e) => /nope/.test(e.vars.token));
});

test("jamais d'évaluation : valeurs et texte restent littéraux", () => {
  const vals = { client_name: "{{ref}} ${1+1} <b>", ref: "SECRET" };
  const m = E.render({ subject: "Salut {{client_name}}", body: "A {{client_name}}\n\nB ${1+1} {{unknown}}" }, vals, { layout: "sobre", brand: "B", color: "#112233", detailRows: [] });
  assert.equal(m.subject, "Salut {{ref}} ${1+1} <b>");
  assert.match(m.text, /A \{\{ref\}\} \$\{1\+1\} <b>/);
  assert.doesNotMatch(m.text + m.html, /SECRET/);
  assert.match(m.html, /\{\{ref\}\} \$\{1\+1\} &lt;b&gt;/);
});

test("échappement HTML des valeurs ET du texte du modèle (pas de HTML libre)", () => {
  const evil = `<script>alert(1)</script>"><img src=x onerror=alert(2)>&'`;
  const m = E.render({ subject: "s", body: `Hi {{client_name}} <b>gras</b> <a href="javascript:alert(3)">x</a>\n\n{{details}}` }, { client_name: evil }, { layout: "moderne", brand: evil, color: "#2f6b4f", footer: evil, detailRows: [["L<", evil]], actions: [{ label: evil, url: "https://x.example/a?b=1&c=2" }, { label: "bad", url: "https://x.example/\"onmouseover=\"x" }] });
  assert.doesNotMatch(m.html, /<script|<img|<b>|<a href="javascript/i);
  assert.match(m.html, /&lt;script&gt;/); assert.match(m.html, /&lt;b&gt;gras&lt;\/b&gt;/);
  assert.match(m.html, /href="https:\/\/x\.example\/a\?b=1&amp;c=2"/); assert.doesNotMatch(m.html, /onmouseover/);
  const tags = [...m.html.matchAll(/<(\w+)/g)].map((x) => x[1].toLowerCase());
  assert.ok(!tags.includes("script") && !tags.includes("img") && !tags.includes("iframe"));
});

test("URL de logo / bouton : seuls http(s) sont rendus", () => {
  const m = E.render({ subject: "s", body: "x" }, {}, { layout: "sobre", brand: "B", color: "#2f6b4f", logoUrl: "javascript:alert(1)", detailRows: [], actions: [{ label: "Go", url: "javascript:alert(1)" }] });
  assert.doesNotMatch(m.html, /javascript:|<img/);
  const ok = E.render({ subject: "s", body: "x" }, {}, { layout: "sobre", brand: "B", color: "#2f6b4f", logoUrl: "https://cdn.example/logo.png", detailRows: [] });
  assert.match(ok.html, /<img src="https:\/\/cdn\.example\/logo\.png"/);
});

test("injection d'en-tête : objet sur une ligne, MIME sans en-tête supplémentaire", () => {
  const m = E.render({ subject: "Hello {{client_name}}", body: "x" }, { client_name: "Eve\r\nBcc: victim@example.org" }, { layout: "sobre", brand: "B", color: "#2f6b4f", detailRows: [] });
  assert.doesNotMatch(m.subject, /[\r\n]/);
  const raw = smtp.buildMessage({ from: "a@b.co", to: "c@d.co", subject: "Hi\r\nBcc: victim@example.org", body: "t", html: "<p>h</p>", host: "h" });
  const head = raw.split("\r\n\r\n")[0];
  assert.doesNotMatch(head, /^Bcc:/m);
});

function parseMime(raw) {
  const [head, ...rest] = raw.split("\r\n\r\n");
  const body = rest.join("\r\n\r\n");
  const ct = /^Content-Type: (.*)$/m.exec(head)[1];
  const b = /boundary="([^"]+)"/.exec(ct);
  if (!b) { const enc = /Content-Transfer-Encoding: (\w+)/.exec(head); return { ct, text: enc ? Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8") : body }; }
  const parts = body.split("--" + b[1]);
  assert.equal(parts.at(-1).trim(), "--", "bordure finale présente");
  return { ct, parts: parts.slice(1, -1).map((p) => parseMime(p.replace(/^\r\n/, "").replace(/\r\n$/, ""))) };
}
test("multipart valide : texte + HTML, avec ou sans pièce iCalendar", () => {
  const base = { from: "R <r@example.org>", to: "c@example.org", subject: "Réservé — é", body: "Texte é\n", html: "<p>HTML é</p>", host: "example.org" };
  let m = parseMime(smtp.buildMessage(base));
  assert.match(m.ct, /^multipart\/alternative/);
  assert.deepEqual(m.parts.map((p) => p.ct.split(";")[0]), ["text/plain", "text/html"]);
  assert.equal(m.parts[0].text, "Texte é\n"); assert.equal(m.parts[1].text, "<p>HTML é</p>");
  m = parseMime(smtp.buildMessage({ ...base, ics: "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n" }));
  assert.match(m.ct, /^multipart\/mixed/);
  assert.match(m.parts[0].ct, /^multipart\/alternative/); assert.equal(m.parts[0].parts.length, 2);
  assert.match(m.parts[1].ct, /^text\/calendar.*method=REQUEST/);
  m = parseMime(smtp.buildMessage({ ...base, html: undefined }));
  assert.match(m.ct, /^text\/plain/); assert.equal(m.text, "Texte é\n");
  assert.match(smtp.buildMessage(base), /^MIME-Version: 1\.0$/m);
});

let t, S, svc, svc2;
test.before(async () => {
  t = await boot();
  S = await t.session();
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, brand_name: "Chez <Léa>", brand_color: "#c0392b", logo_url: "https://cdn.example/logo.png", footer: "12 rue Test" }, S);
  await t.api("POST", "/api/admin/resources", { name: "Cabinet", availability: [1, 2, 3, 4, 5].map((d) => ({ weekday: d, start: "09:00", end: "17:00" })) }, S);
  svc = (await t.api("POST", "/api/admin/services", { name: "Séance", duration_min: 60 }, S)).json;
  svc2 = (await t.api("POST", "/api/admin/services", { name: "Bilan", duration_min: 30 }, S)).json;
});
test.after(async () => { await t.stop(); });

const outbox = (to, kind) => t.app.db.prepare("SELECT * FROM outbox WHERE to_addr=?" + (kind ? " AND kind=?" : "") + " ORDER BY id").all(...(kind ? [to, kind] : [to]));
async function book(email, extra = {}, service = svc) {
  const tk = (await t.api("GET", "/api/public/config")).json.ticket;
  const slot = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${nextWeekday(2)}&days=14`)).json.slots[0].start;
  const r = await t.api("POST", "/api/public/bookings", { slug: service.slug, start: slot, name: "Camille", email, ticket: tk, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
}
const put = (body) => t.api("PUT", "/api/admin/email/template", body, S);

test("courriel de confirmation : multipart texte + HTML, 3 boutons, marque, 600 px, sans ressource obligatoire", async () => {
  const r = await book("a@example.org", { name: "Camille" });
  const m = outbox("a@example.org", "confirmation")[0];
  assert.ok(m.html && m.body);
  assert.match(m.html, /width="600"/); assert.match(m.html, /prefers-color-scheme: dark/); assert.match(m.html, /name="color-scheme"/);
  assert.match(m.html, /#c0392b/i); assert.match(m.html, /<img src="https:\/\/cdn\.example\/logo\.png"/);
  assert.doesNotMatch(m.html, /<script|<link|@import|url\(|<iframe/i);
  assert.match(m.html, /Chez &lt;Léa&gt;/); assert.doesNotMatch(m.html, /Chez <Léa>/);
  for (const w of ["Annuler", "Déplacer", "Ajouter à l&#39;agenda"]) assert.match(m.html, new RegExp(w));
  assert.match(m.html, new RegExp(`/booking/${r.token}\\?do=cancel`)); assert.match(m.html, new RegExp(`/booking/${r.token}\\?do=move`)); assert.match(m.html, new RegExp(`/booking/${r.token}/ics`));
  assert.match(m.body, new RegExp(`Annuler : http.*/booking/${r.token}\\?do=cancel`)); assert.match(m.body, /12 rue Test/);
  assert.ok(m.ics);
});

test("3 styles : sobre, moderne, minimal — rendus différents, valides, choix global", async () => {
  const seen = new Set();
  for (const layout of ["sobre", "moderne", "minimal"]) {
    assert.equal((await t.api("PUT", "/api/admin/settings", { email_layout: layout }, S)).status, 200);
    await book(`l-${layout}@example.org`);
    const m = outbox(`l-${layout}@example.org`, "confirmation")[0];
    assert.match(m.html, /^<!doctype html>/); assert.match(m.html, /<\/html>$/); assert.match(m.html, /width="600"/);
    assert.doesNotMatch(m.html, /<script/i); assert.match(m.html, /role="presentation"/);
    seen.add(m.html.replace(/booking\/[\w-]+/g, "").replace(/\d{1,2}:\d{2}.*?<\//g, ""));
  }
  assert.equal(seen.size, 3);
  assert.equal((await t.api("PUT", "/api/admin/settings", { email_layout: "fancy" }, S)).status, 400);
  await t.api("PUT", "/api/admin/settings", { email_layout: "sobre" }, S);
});

test("modèles éditables : jeton inconnu refusé à l'enregistrement, valide accepté, réinitialiser", async () => {
  let r = await put({ type: "confirmation", lang: "fr", subject: "Salut {{client_name}}", body: "Bonjour {{evil}}" });
  assert.equal(r.status, 400); assert.match(r.json.error, /Variable inconnue : \{\{evil\}\}/);
  r = await put({ type: "confirmation", lang: "en", subject: "Hi", body: "x {{evil}}" });
  assert.match((await t.api("PUT", "/api/admin/email/template", { type: "confirmation", lang: "en", subject: "Hi", body: "x {{evil}}" }, { ...S, headers: { "x-lang": "en" } })).json.error, /Unknown variable: \{\{evil\}\}/);
  assert.equal((await put({ type: "nope", lang: "fr", subject: "a", body: "b" })).status, 400);
  assert.equal((await put({ type: "confirmation", lang: "zz", subject: "a", body: "b" })).status, 400);
  assert.equal((await put({ type: "confirmation", lang: "fr", subject: "a", body: "{{client_name" })).status, 400);
  assert.equal((await t.api("PUT", "/api/admin/email/template", { type: "confirmation", lang: "fr", subject: "a", body: "b" }, { cookie: S.cookie })).status, 403, "CSRF exigé");
  assert.equal((await t.api("PUT", "/api/admin/email/template", { type: "confirmation", lang: "fr", subject: "a", body: "b" })).status, 401);
  r = await put({ type: "confirmation", lang: "fr", subject: "Vu, {{client_name}} ! — {{brand}}", body: "Coucou {{client_name}}\nle {{date}} à {{time}}\n\n{{details}}\n\n<b>gras</b>" });
  assert.equal(r.status, 200);
  const cfg = (await t.api("GET", "/api/admin/email/config", undefined, S)).json;
  assert.equal(cfg.templates.confirmation.fr.custom, true); assert.equal(cfg.templates.confirmation.en.custom, false);
  assert.ok(cfg.tokens.includes("manage_url") && cfg.tokens.includes("cancel_url") && cfg.tokens.includes("client_name"));
  await book("custom@example.org", { name: "Zoé", lang: "fr" });
  const m = outbox("custom@example.org", "confirmation")[0];
  assert.match(m.subject, /^Vu, Zoé ! — Chez <Léa>$/);
  assert.match(m.body, /^Coucou Zoé\nle .+ à \d\d:\d\d/);
  assert.match(m.html, /&lt;b&gt;gras&lt;\/b&gt;/); assert.doesNotMatch(m.html, /<b>gras/);
  r = await put({ type: "confirmation", lang: "fr", reset: true });
  assert.equal((await t.api("GET", "/api/admin/email/config", undefined, S)).json.templates.confirmation.fr.custom, false);
  await book("reset@example.org", { lang: "fr" });
  assert.match(outbox("reset@example.org", "confirmation")[0].subject, /^Confirmation de votre rendez-vous/);
});

test("modèles par langue : le courriel suit la langue de la réservation", async () => {
  await put({ type: "confirmation", lang: "en", subject: "EN {{client_name}}", body: "English body {{ref}}" });
  await put({ type: "confirmation", lang: "fr", subject: "FR {{client_name}}", body: "Corps français {{ref}}" });
  await book("en2@example.org", { lang: "en", name: "Ann" });
  await book("fr2@example.org", { lang: "fr", name: "Anne" });
  assert.equal(outbox("en2@example.org")[0].subject, "EN Ann"); assert.match(outbox("en2@example.org")[0].body, /^English body [A-Z0-9]{8}/);
  assert.equal(outbox("fr2@example.org")[0].subject, "FR Anne"); assert.match(outbox("fr2@example.org")[0].body, /^Corps français /);
  await put({ type: "confirmation", lang: "en", reset: true }); await put({ type: "confirmation", lang: "fr", reset: true });
});

test("injection par les données client : nom malveillant -> échappé, non réinterprété, objet sur une ligne", async () => {
  await put({ type: "confirmation", lang: "fr", subject: "Pour {{client_name}}", body: "Bonjour {{client_name}}\n\n{{details}}" });
  await book("evil@example.org", { name: "<script>alert(1)</script>{{manage_url}}\r\nBcc: x@y.z", lang: "fr" });
  const m = outbox("evil@example.org", "confirmation")[0];
  assert.doesNotMatch(m.subject, /[\r\n]/);
  assert.doesNotMatch(m.html, /<script>alert/);
  assert.match(m.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;\{\{manage_url\}\}/);
  assert.match(m.subject, /\{\{manage_url\}\}/, "le jeton saisi par le client n'est pas évalué");
  await put({ type: "confirmation", lang: "fr", reset: true });
});

test("rappel : global par langue, puis propre au service", async () => {
  await put({ type: "reminder", lang: "fr", subject: "Rappel global {{ref}}", body: "Global {{client_name}}\n\n{{details}}" });
  const b1 = await book("rem1@example.org", { lang: "fr" }), b2 = await book("rem2@example.org", { lang: "fr" }, svc2);
  let r = await t.api("PATCH", "/api/admin/services/" + svc2.id, { reminder_tpl: { fr: { subject: "Spécial bilan {{service}}", body: "Pour {{client_name}} : {{time}}" }, en: { subject: "Special {{service}}", body: "For {{client_name}}" } } }, S);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.reminder_tpl.fr.subject, "Spécial bilan {{service}}");
  r = await t.api("PATCH", "/api/admin/services/" + svc2.id, { reminder_tpl: { fr: { subject: "x", body: "{{pirate}}" } } }, S);
  assert.equal(r.status, 400);
  for (const [who, bk] of [["rem1@example.org", b1], ["rem2@example.org", b2]]) {
    t.app.db.prepare("UPDATE bookings SET start_ts=?, created_at=?, updated_at=? WHERE ref=?").run(Date.now() + 90 * 60000, Date.now() - 48 * 3600000, Date.now() - 48 * 3600000, bk.ref); // réservée il y a 2 jours
  }
  t.app.db.prepare("DELETE FROM reminders_sent").run();
  t.app.mail.reminders();
  const m1 = outbox("rem1@example.org", "reminder")[0], m2 = outbox("rem2@example.org", "reminder")[0];
  assert.match(m1.subject, /^Rappel global [A-Z0-9]{8}$/); assert.match(m1.body, /^Global Camille/);
  assert.equal(m2.subject, "Spécial bilan Bilan"); assert.match(m2.body, /^Pour Camille : \d\d:\d\d/);
  assert.ok(m1.html && m2.html);
  assert.doesNotMatch(m1.html, /do=cancel/, "pas de lien de gestion dans un rappel (jeton non conservé)");
  await put({ type: "reminder", lang: "fr", reset: true });
});

test("annulation, déplacement, fermeture : modèles personnalisables, mêmes garanties", async () => {
  await put({ type: "cancellation", lang: "fr", subject: "Annulé {{ref}}", body: "Adieu {{client_name}}\n{{reason_line}}" });
  await put({ type: "moved", lang: "fr", subject: "Bougé {{ref}}", body: "Nouveau : {{date_time}}\n\n{{details}}" });
  await put({ type: "closure", lang: "fr", subject: "Fermé {{ref}}", body: "Fermeture{{closure_info}} le {{date}}" });
  const b = await book("three@example.org", { lang: "fr" });
  const raw = t.app.bookings.rawByToken(b.token);
  const slots = (await t.api("GET", `/api/public/bookings/${b.token}/slots?from=${nextWeekday(3)}&days=14`)).json.slots;
  await t.api("POST", `/api/public/bookings/${b.token}/move`, { start: slots[slots.length - 1].start });
  t.app.mail.bookingClosureNotice(t.app.bookings.getById(raw.id), "Congés <b>");
  await t.api("POST", `/api/public/bookings/${b.token}/cancel`, { reason: "Raison <i>x</i>" });
  const by = (k) => outbox("three@example.org", k)[0];
  assert.match(by("moved").subject, /^Bougé /); assert.match(by("moved").body, /^Nouveau : /); assert.match(by("moved").html, /do=cancel/);
  assert.match(by("closure").body, /^Fermeture \(Congés <b>\) le /); assert.match(by("closure").html, /Congés &lt;b&gt;/);
  assert.match(by("cancellation").subject, /^Annulé /); assert.match(by("cancellation").body, /Adieu Camille\nMotif : Raison <i>x<\/i>/);
  assert.match(by("cancellation").html, /Raison &lt;i&gt;x&lt;\/i&gt;/); assert.doesNotMatch(by("cancellation").html, /<i>x/);
  for (const k of ["cancellation", "moved", "closure"]) await put({ type: k, lang: "fr", reset: true });
});

test("aperçu en direct (page dédiée, CSP propre) et test à soi-même", async () => {
  let r = await t.api("POST", "/api/admin/email/preview", { type: "confirmation", lang: "en", layout: "moderne", subject: "Hello {{client_name}}", body: "Hi {{client_name}} <i>x</i>\n\n{{details}}", service_id: svc.id }, S);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.subject, "Hello Alex Morgan"); assert.match(r.json.text, /Cancel: http/);
  const page = await fetch(t.base + r.json.url, { headers: { cookie: S.cookie } });
  const html = await page.text();
  assert.equal(page.status, 200); assert.match(html, /<!doctype html>/); assert.match(html, /&lt;i&gt;x&lt;\/i&gt;/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'none'/); assert.doesNotMatch(page.headers.get("content-security-policy"), /script-src/);
  assert.notEqual((await fetch(t.base + r.json.url)).status, 200, "session requise");
  assert.equal((await t.api("POST", "/api/admin/email/preview", { type: "confirmation", lang: "en", body: "{{evil}}" }, S)).status, 400);
  assert.equal((await t.api("POST", "/api/admin/email/preview", { type: "confirmation", lang: "en", layout: "x" }, S)).status, 400);
  r = await t.api("POST", "/api/admin/email/test", { type: "confirmation", lang: "fr" }, S);
  assert.equal(r.status, 409, "SMTP non configuré : refus propre, aucun envoi à un tiers");
  assert.equal((await t.api("POST", "/api/admin/email/test", { type: "confirmation", lang: "fr", to: "tiers@example.org" }, S)).status, 409);
});
