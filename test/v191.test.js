"use strict";
// 1.9.1 : charte par défaut (sauge), instances existantes inchangées, corrections des constats du guide.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const root = path.join(__dirname, "..");
const rd = (...p) => fs.readFileSync(path.join(root, ...p), "utf8");
const admin = rd("public", "admin.js");
const lumOf = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0); };
const ratio = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test("une instance qui a enregistré couleur et logo les garde ; une instance neuve reçoit la sauge", () => {
  const S = require("../src/settings");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const fresh = S.make(db);
  assert.equal(fresh.get("brand_color"), "#2f6b4f");
  assert.equal(fresh.all().brand_color, "#2f6b4f");
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run("brand_color", JSON.stringify("#5b4cf5"));
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run("logo_url", JSON.stringify("https://cdn.example.org/logo.png"));
  const old = S.make(db);
  assert.equal(old.get("brand_color"), "#5b4cf5");
  assert.equal(old.all().brand_color, "#5b4cf5");
  assert.equal(old.get("logo_url"), "https://cdn.example.org/logo.png");
});

test("sauge par défaut : plus aucun violet par défaut dans le code, le CSS, les courriels et les docs", () => {
  for (const f of [["src", "settings.js"], ["src", "emailtpl.js"], ["src", "db.js"], ["public", "app.css"], ["public", "admin.js"], ["README.md"], ["docs", "guide", "14-personnalisation.md"], ["docs", "guide", "en", "14-personnalisation.md"]]) {
    assert.doesNotMatch(rd(...f), /#5b4cf5/i, f.join("/"));
  }
  const E = require("../src/emailtpl");
  const html = E.render({ subject: "s", body: "x" }, {}, { layout: "moderne", brand: "B", color: "pas-une-couleur", detailRows: [] }).html;
  assert.match(html, /#2f6b4f/i);
  assert.doesNotMatch(html, /5b4cf5/i);
});

test("contraste de la sauge : texte blanc et lien à 4,5:1 en clair, bordure de champ à 3:1 en clair et en sombre", () => {
  assert.ok(ratio("#ffffff", "#2f6b4f") >= 4.5);
  const css = rd("public", "app.css");
  const lightFb = /:root\{--field-border:(#[0-9a-f]{6})\}/.exec(css)[1];
  const darkFb = /prefers-color-scheme:dark\)\{:root\{--field-border:(#[0-9a-f]{6})\}/.exec(css)[1];
  for (const bg of ["#ffffff", "#f9f9f8", "#f3f3f1"]) assert.ok(ratio(lightFb, bg) >= 3, "clair " + bg);
  for (const bg of ["#161615", "#1c1c1b", "#191918", "#242423"]) assert.ok(ratio(darkFb, bg) >= 3, "sombre " + bg);
  assert.match(css, /input,select,textarea\{border-color:var\(--field-border\)\}/);
});

test("l'export CSV des clients est masqué au rôle Équipe (le serveur répond 403)", () => {
  assert.match(admin, /isAdmin\(\) \? h\("a", \{ class: "btn", href: "\/api\/admin\/bookings\/export\?" \+ exportQ \}, "Exporter \(CSV\)"\) : null/);
});

test("titres des pages alignés sur le menu", () => {
  assert.match(admin, /pageHead\("Courriels \(SMTP\)"/);
  assert.match(admin, /pageHead\("Accès \(SSO\)"/);
  assert.match(admin, /\["email", "Courriels \(SMTP\)"/);
  assert.match(admin, /\["access", "Accès \(SSO\)"/);
});

test("page Intégrations : plus de renvoi aux variables, éditeur de webhook avec tous les événements émis", () => {
  const i = admin.indexOf("async function integrationsPage");
  const page = admin.slice(i, admin.indexOf("const INTEG_SECTIONS", i));
  assert.doesNotMatch(page, /WEBHOOKS_ENABLED|MCP_ENABLED|ALLOW_PRIVATE_WEBHOOKS/);
  assert.match(page, /Réglages des intégrations/);
  assert.doesNotMatch(admin, /désactivés \(WEBHOOKS_ENABLED\)/);
  const line = /Tous les événements : ([^"]+)\./.exec(admin)[1].split(", ");
  const emitted = new Set();
  for (const f of fs.readdirSync(path.join(root, "src")).filter((x) => x.endsWith(".js"))) {
    for (const m of rd("src", f).matchAll(/(?:hooks\.emit|\bevent)\(\s*"([a-z]+\.[a-z]+)"/g)) emitted.add(m[1]);
  }
  assert.ok(emitted.has("booking.paid") && emitted.has("waitlist.joined"));
  for (const e of emitted) assert.ok(line.includes(e), "éditeur sans " + e);
  assert.match(rd("src", "routes-admin.js"), /"booking\.paid", "waitlist\.joined", "waitlist\.offered", "waitlist\.expired", "waitlist\.converted", "ping"/);
});

test("page Équipe : texte exact sur le rôle Équipe", () => {
  assert.doesNotMatch(admin, /consultation de la configuration/);
  assert.match(admin, /Équipe : Activité \(tableau de bord, agenda, rendez-vous, liste d'attente\) et Mon compte, sans accès à la configuration/);
});

test(".env.example : variables lues par le code, TRUST_PROXY expliqué, renvois valides", () => {
  const env = rd(".env.example");
  for (const v of ["HOST", "LOG_REQUESTS", "BACKUP_AUTO", "BACKUP_DIR", "PW_SCRYPT_LOG2N", "OIDC_SCOPES"]) assert.match(env, new RegExp("^#?" + v + "=", "m"), v);
  assert.match(env, /valeur est 0/);
  for (const f of [".env.example", "compose.yaml", "README.md"]) assert.doesNotMatch(rd(f), /docs-notes\//, f);
  assert.ok(fs.existsSync(path.join(root, "docs", "mise-a-jour.md")));
});

test("README et docs : chemins de menu, format de sauvegarde et Node cohérents avec le code", () => {
  const readme = rd("README.md");
  assert.doesNotMatch(readme, /Administration → /);
  assert.match(readme, /Accès et équipe › Accès \(SSO\)/);
  assert.match(readme, /Données et sécurité › Données personnelles/);
  assert.match(readme, /Offre › Paiement/);
  assert.match(readme, /RDVB3/);
  assert.doesNotMatch(readme, /Node\.js 24 et SQLite/);
  assert.match(readme, /22\.13/);
  assert.match(readme, /3 derniers jours/);
  assert.match(rd("docs", "sms-webhook.md"), /Communication › \*\*Messages courts \(SMS\)\*\*/);
  assert.match(rd("src", "backup.js"), /RDVB3/);
});

test("logo par défaut : monogramme lisible, favicon dédié, servi par les pages", () => {
  const logo = rd("public", "logo.svg");
  assert.match(logo, /viewBox="0 0 48 48"/);
  assert.match(logo, /aria-label="Rdvisio"/);
  assert.ok(ratio("#ffffff", "#2f6b4f") >= 3);
  const fav = rd("public", "favicon.svg");
  assert.match(fav, /stroke-width="5\.6"/);
});

test("garde de contraste : la sauge donne texte blanc, encre des liens à 4,5:1 sur fond et fond teinté, en clair et en sombre", () => {
  const vm = require("node:vm");
  const ctx = { Intl, Date, Math, console, I18N: { t: (k) => k, lang: "fr", intl: "fr-FR" }, t: (k) => k, localStorage: undefined };
  vm.createContext(ctx);
  vm.runInContext(rd("public", "common.js") + "\n;this.__x = { brandGuard, ratioOf, parseHex };", ctx);
  const { brandGuard, ratioOf, parseHex } = ctx.__x;
  for (const dark of [false, true]) {
    const g = brandGuard("#2f6b4f", dark);
    assert.equal(g.onBrand, "#ffffff", "texte blanc sur la sauge");
    assert.ok(ratioOf(parseHex("#2f6b4f"), parseHex(g.onBrand)) >= 4.5);
    assert.ok(ratioOf(parseHex(g.ink), parseHex(dark ? "#1c1c1b" : "#ffffff")) >= 4.5, "encre " + dark);
  }
  assert.equal(brandGuard("#2f6b4f", false).inkChanged, false);
  assert.ok(brandGuard("#2f6b4f", true).focus, "anneau de focus corrigé en sombre (sauge 2,8:1 sur fond sombre)");
});
