"use strict";
// Guide utilisateur (docs/guide) : jumeaux FR/EN, index, variables d'environnement, liens, menus cités.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const G = path.join(ROOT, "docs", "guide");
const read = (p) => fs.readFileSync(p, "utf8");
const pages = (dir) => fs.readdirSync(dir).filter((f) => /^\d\d-.*\.md$/.test(f)).sort();
const FR = pages(G), EN = pages(path.join(G, "en"));
/** Texte sans blocs de code ni code en ligne. */
const prose = (s) => s.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
const srcAll = fs.readdirSync(path.join(ROOT, "src")).filter((f) => f.endsWith(".js")).map((f) => read(path.join(ROOT, "src", f))).join("\n");
const sections = (md) => { const out = {}; let cur = null; for (const l of md.split("\n")) { const m = /^## (.*)/.exec(l); if (m) cur = m[1]; else if (cur) (out[cur] = out[cur] || []).push(l); } return out; };
const vars = (lines) => lines.map((l) => /^\| `([A-Z][A-Z0-9_]+)` \|/.exec(l)).filter(Boolean).map((m) => m[1]);

test("chaque page FR a son jumeau EN, et inversement", () => {
  assert.ok(FR.length >= 19, "au moins 19 pages");
  assert.deepStrictEqual(EN, FR);
});

test("un seul titre H1 par page, même structure FR/EN", () => {
  for (const lang of ["", "en"]) for (const f of FR) {
    const md = read(path.join(G, lang, f));
    assert.strictEqual((prose(md).match(/^# /gm) || []).length, 1, `${lang}/${f} : un seul H1`);
    assert.ok(/^# \S/.test(md), `${lang}/${f} : commence par le H1`);
  }
  for (const f of FR) {
    const a = read(path.join(G, f)), b = read(path.join(G, "en", f));
    assert.strictEqual((prose(a).match(/^## /gm) || []).length, (prose(b).match(/^## /gm) || []).length, `${f} : même nombre de sections`);
    assert.strictEqual((a.match(/^```/gm) || []).length, (b.match(/^```/gm) || []).length, `${f} : même nombre de blocs de code`);
  }
});

test("pas de HTML dans les pages", () => {
  for (const lang of ["", "en"]) for (const f of FR) assert.ok(!/<\/?[a-zA-Z][^>]*>/.test(prose(read(path.join(G, lang, f)))), `${lang}/${f}`);
});

test("index.json : liste ordonnée cohérente avec les fichiers et les titres", () => {
  const idx = JSON.parse(read(path.join(G, "index.json")));
  assert.ok(Array.isArray(idx));
  assert.deepStrictEqual(idx.map((x) => x.file), FR);
  for (const x of idx) {
    assert.deepStrictEqual(Object.keys(x).sort(), ["file", "title_en", "title_fr"]);
    assert.strictEqual(x.title_fr, read(path.join(G, x.file)).split("\n")[0].slice(2));
    assert.strictEqual(x.title_en, read(path.join(G, "en", x.file)).split("\n")[0].slice(2));
  }
});

for (const [lang, dir] of [["FR", G], ["EN", path.join(G, "en")]]) {
  test(`variables d'environnement ${lang} : celles du tableau existent dans src/ ou compose.yaml, et toutes celles de config.js y figurent`, () => {
    const sec = sections(read(path.join(dir, "19-variables-environnement.md")));
    const names = Object.keys(sec);
    assert.strictEqual(names.length, 2);
    const app = vars(sec[names[0]]), cmp = vars(sec[names[1]]);
    assert.ok(app.length >= 38);
    assert.strictEqual(new Set(app.concat(cmp)).size, app.length + cmp.length, "pas de doublon");
    for (const v of app) assert.ok(new RegExp(`\\b${v}\\b`).test(srcAll), `${v} absent de src/`);
    const compose = read(path.join(ROOT, "compose.yaml"));
    for (const v of cmp) assert.ok(new RegExp(`\\b${v}\\b`).test(compose), `${v} absent de compose.yaml`);
    const real = new Set([...read(path.join(ROOT, "src", "config.js")).matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
    real.add("PW_SCRYPT_LOG2N");
    for (const v of real) assert.ok(app.includes(v), `${v} manque dans le tableau`);
  });
}

test("les valeurs par défaut du tableau suivent src/config.js", () => {
  const cfg = read(path.join(ROOT, "src", "config.js"));
  const md = read(path.join(G, "19-variables-environnement.md"));
  const cell = (v) => { const m = new RegExp(`^\\| \`${v}\` \\| ([^|]*) \\|`, "m").exec(md); return m && m[1]; };
  for (const [v, re, shown] of [["PORT", /int\(env\.PORT, (\d+)\)/, "`$1`"], ["SESSION_HOURS", /int\(env\.SESSION_HOURS, (\d+)\)/, "`$1`"], ["BACKUP_KEEP", /int\(env\.BACKUP_KEEP, (\d+)\)/, "`$1`"],
    ["AUDIT_RETENTION_DAYS", /int\(env\.AUDIT_RETENTION_DAYS, (\d+)\)/, "`$1`"], ["IP_RETENTION_DAYS", /int\(env\.IP_RETENTION_DAYS, (\d+)\)/, "`$1`"], ["TRUST_PROXY", /int\(env\.TRUST_PROXY, (\d+)\)/, "`$1`"],
    ["MCP_ENABLED", /bool\(env\.MCP_ENABLED, (true|false)\)/, "`$1`"], ["WEBHOOKS_ENABLED", /bool\(env\.WEBHOOKS_ENABLED, (true|false)\)/, "`$1`"], ["AUTH_LOCAL", /bool\(env\.AUTH_LOCAL, (true|false)\)/, "`$1`"],
    ["BACKUP_AUTO", /bool\(env\.BACKUP_AUTO, (true|false)\)/, "`$1`"], ["LOG_REQUESTS", /bool\(env\.LOG_REQUESTS, (true|false)\)/, "`$1`"], ["UPDATE_REPO", /env\.UPDATE_REPO \|\| "([^"]+)"/, "`$1`"],
    ["OIDC_SCOPES", /env\.OIDC_SCOPES \|\| "([^"]+)"/, "`$1`"], ["OIDC_DEFAULT_ROLE", /env\.OIDC_DEFAULT_ROLE \|\| "([^"]+)"/, "`$1`"]]) {
    const m = re.exec(cfg); assert.ok(m, v);
    assert.strictEqual(cell(v), m[0] && shown.replace("$1", m[1]), v);
  }
});

test("liens relatifs valides, images déclarées dans images.txt", () => {
  const listed = new Set(read(path.join(G, "images.txt")).split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split("|")[0].trim()));
  assert.ok(listed.size >= 1);
  const used = new Set();
  for (const lang of ["", "en"]) for (const f of FR) {
    const dir = path.join(G, lang), md = prose(read(path.join(dir, f))).concat("\n", (read(path.join(dir, f)).match(/!?\[[^\]]*\]\([^)]*\)/g) || []).join("\n"));
    for (const m of md.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[2];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const file = path.resolve(dir, target.split("#")[0]);
      if (m[1] === "!") {
        const name = path.basename(file);
        assert.strictEqual(file, path.join(ROOT, "docs", "img", name), `${lang}/${f} : image hors de docs/img (${target})`);
        assert.ok(listed.has(name), `${lang}/${f} : ${name} absente de images.txt`);
        used.add(name);
      } else assert.ok(fs.existsSync(file), `${lang}/${f} : lien cassé ${target}`);
    }
  }
  for (const n of listed) assert.ok(used.has(n), `${n} listée mais jamais utilisée`);
});

test("les menus cités en gras existent dans public/admin.js", () => {
  const js = read(path.join(ROOT, "public", "admin.js"));
  const menu = js.match(/const MENU = \[[\s\S]*?\n\];/)[0], pg = js.match(/const PAGES = \[[\s\S]*?\n\];/)[0];
  const top = new Set([...menu.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]));
  top.add("Mon compte");
  const labels = new Set([...pg.matchAll(/\["\w+", "([^"]+)", \w+,/g)].map((m) => m[1]));
  const groups = new Set(["Activité", "Offre", "Communication", "Accès et équipe", "Données et sécurité", "Système"]);
  assert.ok(top.has("Offre") && top.has("Système") && labels.has("À propos") && labels.has("Accès (SSO)"));
  let checked = 0;
  for (const lang of ["", "en"]) for (const f of FR) for (const m of read(path.join(G, lang, f)).matchAll(/\*\*([^*\n]+? › [^*\n]+?)\*\*/g)) {
    const seg = m[1].split(" › ").map((s) => s.trim());
    if (!top.has(seg[0])) continue;
    checked++;
    if (groups.has(seg[0]) && seg[1]) assert.ok(labels.has(seg[1]), `${lang}/${f} : page « ${seg[1]} » inconnue dans « ${m[1]} »`);
  }
  assert.ok(checked > 20);
});
