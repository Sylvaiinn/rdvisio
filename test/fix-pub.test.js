"use strict";
/* Pages publiques : accessibilité, contraste de la marque, textes, téléphone invalide.
   Les contrôles de structure sont statiques (pas de navigateur dans la suite) ; le comportement clavier est documenté dans docs/notes-fix-pub.md. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { boot, nextWeekday } = require("./helper");

const PUB = path.join(__dirname, "..", "public");
const read = (f) => fs.readFileSync(path.join(PUB, f), "utf8");
const loc = (l) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "src", "locales", l + ".json"), "utf8"));
const FR = loc("fr"), EN = loc("en");

/** Charge common.js hors navigateur (logique pure : couleurs, fuseau). */
function loadCommon() {
  const ctx = { Intl, Date, Math, console, I18N: { t: (k) => k, lang: "fr", intl: "fr-FR" }, t: (k) => k, localStorage: undefined };
  vm.createContext(ctx);
  vm.runInContext(read("common.js") + "\n;this.__x = { brandGuard, tzLabel, ratioOf, parseHex, fmtDayKey: typeof fmtDayKey };", ctx);
  return ctx.__x;
}

test("clés ajoutées : présentes en FR et EN, et toutes les clés littérales des pages publiques existent", () => {
  const files = ["book.js", "manage.js", "waitlist.js", "common.js", "i18n.js"];
  const used = new Set();
  for (const f of files) for (const m of read(f).matchAll(/\bt\("([a-z0-9_.]+)"/g)) used.add(m[1]);
  for (const f of files) for (const m of read(f).matchAll(/\bpubPlural\("([a-z0-9_.]+)"/g)) { used.add(m[1] + "_one"); used.add(m[1] + "_other"); }
  for (const m of read("book.js").matchAll(/t\(S\.step === 3 \? "([a-z0-9_.]+)" : "([a-z0-9_.]+)"\)/g)) { used.add(m[1]); used.add(m[2]); }
  assert.ok(used.size > 60, "extraction des clés");
  for (const k of used) { assert.ok(k in FR, "fr : clé manquante " + k); assert.ok(k in EN, "en : clé manquante " + k); }
});

test("m2 : téléphone invalide = message exact, téléphone absent = message « requis » (API)", async () => {
  const t = await boot();
  try {
    const S = await t.session();
    await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100 }, S);
    const monday = nextWeekday(1);
    const r = (await t.api("POST", "/api/admin/resources", { name: "Alice", kind: "person", availability: [{ weekday: 1, start: "09:00", end: "12:00" }] }, S)).json;
    const svc = (await t.api("POST", "/api/admin/services", { name: "Appel", duration_min: 30, resource_ids: [r.id], require_phone: true }, S)).json;
    const slot = (await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${monday}&days=1`)).json.slots[0];
    const go = async (phone, lang) => {
      const cfg = (await t.api("GET", "/api/public/config")).json;
      return t.api("POST", "/api/public/bookings", { slug: svc.slug, start: slot.start, name: "Client Test", email: "c@example.org", phone, ticket: cfg.ticket }, { headers: { "x-lang": lang } });
    };
    let x = await go("abc", "fr");
    assert.equal(x.status, 400); assert.equal(x.json.error, "Numéro de téléphone invalide (6 chiffres minimum).");
    x = await go("abc", "en");
    assert.equal(x.json.error, "Invalid phone number (at least 6 digits).");
    x = await go("", "fr");
    assert.equal(x.status, 400); assert.equal(x.json.error, "Numéro de téléphone requis.");
    x = await go("06 12 34 56 78", "fr");
    assert.equal(x.status, 201, JSON.stringify(x.json));
  } finally { await t.stop(); }
});

test("m3 : « envoi trop rapide » compréhensible dans les deux langues, sans l'anglais dans fr", () => {
  assert.match(FR["err.form_too_fast"], /patientez/);
  assert.doesNotMatch(FR["err.form_too_fast"], /Submitted/i);
  assert.match(EN["err.form_too_fast"], /too quickly/);
  assert.ok(!/refresh|nouveau ticket/i.test(FR["err.form_too_fast"]));
});

test("M4 : garde de contraste de la couleur de marque (--on-brand, --brand-ink)", () => {
  const { brandGuard, ratioOf, parseHex } = loadCommon();
  const yellow = brandGuard("#f5c518", false);
  assert.equal(yellow.onBrand, "#111111");
  assert.equal(brandGuard("#c65d00", false).onBrand, "#000000", "teinte moyenne : noir pur pour atteindre 4,5:1");
  assert.ok(ratioOf(parseHex("#f5c518"), parseHex(yellow.onBrand)) >= 4.5);
  assert.ok(yellow.inkChanged && yellow.focus, "encre et anneau de focus corrigés pour une marque claire");
  const def = brandGuard("#2f6b4f", false);
  assert.equal(def.onBrand, "#ffffff"); assert.equal(def.inkChanged, false); assert.equal(def.focus, null); assert.equal(def.hover, null);
  assert.equal(brandGuard("pas-une-couleur", false), null);
  assert.equal(brandGuard("#abc", false).onBrand, "#111111");
  // balayage déterministe : texte sur marque >= 4.5:1 (toujours possible) et encre >= 4.5:1 sur fond et sur fond teinté, clair et sombre
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const mix = (c, s, p) => c.map((v, i) => Math.round(v * p + s[i] * (1 - p)));
  for (let i = 0; i < 400; i++) {
    const hex = "#" + [0, 0, 0].map(() => Math.floor(rnd() * 256).toString(16).padStart(2, "0")).join("");
    for (const dark of [false, true]) {
      const g = brandGuard(hex, dark), b = parseHex(hex), surf = dark ? [28, 28, 27] : [255, 255, 255];
      assert.ok(ratioOf(b, parseHex(g.onBrand)) >= 4.5, `texte sur ${hex}`);
      const ink = parseHex(g.ink);
      assert.ok(ratioOf(ink, surf) >= 4.5, `encre ${hex} ${dark}`);
      assert.ok(ratioOf(ink, mix(b, surf, dark ? 0.24 : 0.09)) >= 4.5, `encre sur fond teinté ${hex} ${dark}`);
    }
  }
});

test("M4 : l'application CSS utilise --on-brand sans toucher aux règles existantes (bloc en fin de fichier)", () => {
  const css = read("app.css"), i = css.indexOf("/* ── Pages publiques");
  assert.ok(i > css.length / 2, "bloc commenté en fin de fichier");
  const block = css.slice(i);
  for (const sel of [".cal .day.sel", ".time[aria-pressed=true]", "button.primary", "--brand-hover", ".sr-only", ".skip", "--field-border"]) assert.ok(block.includes(sel), sel);
  assert.match(block, /prefers-color-scheme:dark[^}]*--field-border/);
});

test("m5 : fuseau lisible (ville + décalage), pas l'identifiant brut", () => {
  const { tzLabel } = loadCommon();
  const ms = Date.UTC(2026, 11, 8, 12);
  assert.match(tzLabel("Europe/Paris", ms), /^Paris, (UTC|GMT)\+1$/);
  assert.match(tzLabel("America/New_York", ms), /^New York, (UTC|GMT)[−-]5$/);
  assert.equal(tzLabel("UTC", ms), "UTC");
  assert.equal(tzLabel("Zone/Inconnue", ms), "Inconnue");
  assert.ok(!read("book.js").includes(".replace(/_/g"), "plus d'identifiant IANA brut dans book.js");
  assert.ok(!read("manage.js").includes(".replace(/_/g"));
});

test("B2 : calendrier public = grille ARIA valide, tabindex itinérant, flèches, annonces", () => {
  const js = read("book.js");
  for (const r of ['role: "grid"', 'role: "row"', 'role: "columnheader"', 'role: "gridcell"', '"aria-selected"', '"aria-current"']) assert.ok(js.includes(r), r);
  assert.ok(!/"aria-pressed": on \?/.test(js), "aria-pressed remplacé par aria-selected sur les jours");
  assert.ok(js.includes('tabindex: key === tabKey ? "0" : "-1"'), "un seul jour tabulable");
  for (const k of ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown"]) assert.ok(js.includes(`"${k}"`), k);
  assert.ok(js.includes("pubAnnounce("), "annonces polies");
  assert.match(js, /function selectDay[^]*times-title[^]*focus\(\)/, "focus sur le titre de la liste après le choix du jour");
  assert.ok(!js.includes("role: \"radiogroup\""), "m7 : plus de radiogroup imbriqué dans le fieldset");
  const common = read("common.js");
  assert.match(common, /role: "status", "aria-live": "polite"/);
});

test("m7 : jour complet = un message, plus de boutons « complet » en série ; jour choisi distingué", () => {
  const js = read("book.js");
  assert.ok(!js.includes('"book.time_full"'), "plus de bouton par créneau complet");
  assert.ok(js.includes('t("book.day_full_msg")'));
  assert.ok(/fullDays\.has\(S\.day\)/.test(js));
  assert.match(read("app.css"), /\.cal \.day\.sel,\.cal \.day\.sel:hover\{background:var\(--brand\)\}/);
});

test("M1 : 409 créneau pris = message persistant, formulaire conservé, retour au choix avec focus", () => {
  const js = read("book.js");
  assert.ok(!/setTimeout\([^)]*pick\(\)[^)]*1600/.test(js) && !js.includes("1600"), "plus de retour automatique à 1,6 s");
  assert.match(js, /function taken[^]*S\.draft = draftOf\(f\)[^]*book\.pick_other/);
  assert.match(js, /function restoreDraft/);
  assert.match(js, /S\.flashFocus/);
  assert.match(js, /err\.status !== 429/, "le ticket n'est pas rafraîchi après un envoi trop rapide");
});

test("M2 : main, lien d'évitement, titres de page par étape, focus sur la confirmation (réservation, gestion, attente)", () => {
  const book = read("book.js"), manage = read("manage.js"), wl = read("waitlist.js"), common = read("common.js");
  assert.match(common, /const pubMain = .*h\("main", \{ id: "main", tabindex: "-1" \}/);
  assert.match(common, /const pubSkip = .*class: "skip", href: "#main"/);
  assert.match(common, /e\.preventDefault\(\); const m = \$\("#main"\)/, "le lien d'évitement ne déclenche pas popstate");
  assert.match(book, /function shell[^]*pubSkip\(\)[^]*pubMain\(/);
  assert.match(manage, /pubSkip\(\)[^]*pubMain\(/);
  assert.match(book, /pubTitle\(t\("pt\.step"/);
  assert.match(book, /done-title[^]*ttl\.focus/);
  assert.match(manage, /pubTitle\(t\("manage\.title"\)/);
  assert.match(wl, /pubTitle\(t\("wlp\.title"/);
  assert.ok(!book.includes('$("#main")'), "#main désigne le <main>, plus la section d'étape");
});

test("M8 : liste d'attente publique = libellés visibles, titre relié, résultat annoncé et focalisé", () => {
  const js = read("book.js");
  const fn = js.slice(js.indexOf("function waitlist()"), js.indexOf("function seatPicker()"));
  assert.match(fn, /h\("label", \{ for: id \}/);
  assert.match(fn, /autocomplete: "name"/); assert.match(fn, /autocomplete: "email"/);
  assert.match(fn, /"aria-labelledby": "wl-title"/);
  assert.match(fn, /role: "status"[^]*status\.focus\(\)|status\.focus\(\)/);
  assert.ok(!/aria-label": t\("common\.(name|email)"\)/.test(fn), "plus de nom accessible réduit à un aria-label");
  assert.ok(!/toast\(err\.message/.test(fn), "erreur inline annoncée, plus de toast");
});

test("m10 : date lisible sur la page de liste d'attente, h1, confirmation de désinscription, annonce du résultat", () => {
  const wl = read("waitlist.js");
  assert.match(wl, /fmtDayKey\(e\.date\)/);
  assert.ok(!/wlp\.day", \{ date: e\.date \}/.test(wl));
  assert.match(wl, /h\("h1"/);
  assert.match(wl, /confirm\(t\("wlp\.confirm_leave"\)\)/);
  assert.match(wl, /role: "status", tabindex: "-1"/);
  const { fmtDayKey } = loadCommon();
  assert.equal(fmtDayKey, "function");
});

test("M5 (ergonomie) : report = créneau actuel indiqué, sélection puis confirmation explicite", () => {
  const js = read("manage.js");
  assert.match(js, /x\.start === cur/);
  assert.match(js, /manage\.current_mark/);
  assert.match(js, /pickSlot = x; paintSlots\("confirm"\)/, "un clic sélectionne seulement");
  assert.match(js, /manage\.confirm_move/);
  const handlers = [...js.matchAll(/move\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(handlers.filter((a) => a !== "start"), ["pickSlot.start"], "un seul appel move(), depuis le bouton de confirmation");
  assert.ok(!/click: \(\) => move\(x\.start\)/.test(js));
});

test("a11y mineurs : focus de la langue, défilement et toast", () => {
  assert.match(read("i18n.js"), /querySelector\("\.lang-pick"\)[^]*focus\(\)/);
  const all = ["book.js", "manage.js", "common.js"].map(read).join("\n");
  assert.ok(!/behavior: "smooth"/.test(all.replace('behavior: pubReduced() ? "auto" : "smooth"', "")), "défilement doux seulement hors reduced-motion");
  assert.match(read("common.js"), /role: bad \? "alert" : "status"/);
  assert.match(read("app.css"), /button\.link\{min-height:24px\}/);
});
