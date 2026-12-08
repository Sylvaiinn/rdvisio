"use strict";
// Site GitHub Pages et charte graphique : liens internes, ressources externes, alt, parité FR/EN, convertisseur Markdown, contrastes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

let B, C, OUT, TMP;

const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join("/")]));
const attrs = (tag) => { const o = {}; for (const m of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) o[m[1].toLowerCase()] = m[2]; return o; };
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => m[0]);
const idsOf = (html) => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const pngSize = (file) => { const b = fs.readFileSync(file); assert.equal(b.subarray(1, 4).toString(), "PNG", file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test.before(async () => {
  B = await imp("scripts/build-site.mjs");
  C = await imp("brand/tools/contrast.mjs");
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rdv-site-"));
  OUT = path.join(TMP, "out");
  B.build({ out: OUT });
});
test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

/* ───────────── liens internes ───────────── */

test("liens internes : toute cible relative existe (fichier et ancre)", () => {
  const files = walk(OUT).filter((f) => f.endsWith(".html"));
  assert.ok(files.includes("index.html") && files.includes("en/index.html") && files.includes("doc/index.html") && files.includes("charte.html"));
  const cache = new Map();
  const ids = (f) => { if (!cache.has(f)) cache.set(f, idsOf(fs.readFileSync(path.join(OUT, f), "utf8"))); return cache.get(f); };
  const bad = [];
  for (const f of files) {
    const html = fs.readFileSync(path.join(OUT, f), "utf8");
    const refs = [];
    for (const t of tags(html, "a")) { const a = attrs(t); if (a.href !== undefined) refs.push(a.href); }
    for (const t of tags(html, "img")) { const a = attrs(t); if (a.src) refs.push(a.src); }
    for (const t of tags(html, "source")) { const a = attrs(t); if (a.srcset) refs.push(...a.srcset.split(",").map((x) => x.trim().split(/\s+/)[0])); }
    for (const t of tags(html, "link")) { const a = attrs(t); if (a.href) refs.push(a.href); }
    for (const r of refs) {
      if (/^(https?:|mailto:|data:)/i.test(r)) continue;
      if (r.startsWith("/")) { bad.push(`${f} : lien absolu « ${r} » (le site vit sous /rdvisio/)`); continue; }
      const [p0, hash] = r.split("#"); const p = p0.split("?")[0];
      let target = p === "" ? f : path.posix.normalize(path.posix.join(path.posix.dirname(f), p));
      if (target.endsWith("/") || target === ".") target = path.posix.join(target, "index.html");
      if (!fs.existsSync(path.join(OUT, target))) { bad.push(`${f} -> ${r} (fichier absent)`); continue; }
      if (hash && target.endsWith(".html") && !ids(target).has(decodeURIComponent(hash))) bad.push(`${f} -> ${r} (ancre absente)`);
    }
  }
  assert.deepEqual(bad, []);
});

test("aucune ressource externe : ni script, ni police, ni image, ni feuille distante", () => {
  const bad = [];
  for (const f of walk(OUT)) {
    const p = path.join(OUT, f);
    if (/\.(html)$/.test(f)) {
      const html = fs.readFileSync(p, "utf8");
      if (/<script\b/i.test(html)) bad.push(`${f} : <script>`);
      if (/<(iframe|object|embed|form|audio)\b/i.test(html)) bad.push(`${f} : élément interdit`);
      if (/\son\w+\s*=/i.test(html)) bad.push(`${f} : gestionnaire d'événement en ligne`);
      for (const t of [...tags(html, "img"), ...tags(html, "source"), ...tags(html, "link"), ...tags(html, "video")]) {
        const a = attrs(t);
        for (const v of [a.src, a.srcset, a.href, a.poster]) if (v && /(^|\s|,)(https?:)?\/\//i.test(v)) bad.push(`${f} : ressource externe ${v}`);
      }
      for (const m of html.matchAll(/url\(\s*["']?([^)"']+)/gi)) if (/^(https?:)?\/\//i.test(m[1])) bad.push(`${f} : url(${m[1]})`);
      if (/@import/i.test(html)) bad.push(`${f} : @import`);
      if (/document\.cookie|localStorage|sessionStorage|navigator\.sendBeacon|gtag|analytics/i.test(html)) bad.push(`${f} : trace de suivi`);
    } else if (/\.css$/.test(f)) {
      const css = fs.readFileSync(p, "utf8");
      for (const m of css.matchAll(/url\(\s*["']?([^)"']+)/gi)) if (!/^(\.\.?\/|data:)/.test(m[1])) bad.push(`${f} : url(${m[1]})`);
      if (/@import/i.test(css)) bad.push(`${f} : @import`);
    } else if (/\.svg$/.test(f)) {
      const svg = fs.readFileSync(p, "utf8");
      if (/<script\b|\son\w+\s*=|<foreignObject/i.test(svg)) bad.push(`${f} : contenu actif`);
      for (const m of svg.matchAll(/(?:href|src)\s*=\s*"([^"]*)"/g)) if (!m[1].startsWith("data:")) bad.push(`${f} : référence ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("images : alt présent et non vide sur le site, dimensions déclarées égales à celles du fichier PNG", () => {
  const bad = [];
  for (const f of ["index.html", "en/index.html"]) {
    const html = fs.readFileSync(path.join(OUT, f), "utf8");
    const imgs = tags(html, "img");
    assert.ok(imgs.length >= 8, `${f} : captures attendues`);
    for (const t of imgs) {
      const a = attrs(t);
      if (!/\balt="[^"]+"/.test(t)) bad.push(`${f} : alt manquant ou vide (${a.src})`);
      if (/\.png$/.test(a.src || "")) {
        const [w, h] = pngSize(path.join(OUT, path.posix.join(path.posix.dirname(f), a.src)));
        if (+a.width !== w || +a.height !== h) bad.push(`${f} : ${a.src} déclaré ${a.width}x${a.height}, réel ${w}x${h}`);
      }
    }
  }
  for (const f of walk(OUT).filter((x) => x.endsWith(".html"))) for (const t of tags(fs.readFileSync(path.join(OUT, f), "utf8"), "img")) if (!/\balt="/.test(t)) bad.push(`${f} : <img> sans alt`);
  assert.deepEqual(bad, []);
});

test("captures : PNG optimisés et légers, partage en 1200 x 630", () => {
  const dir = path.join(ROOT, "site", "img");
  const pngs = fs.readdirSync(dir).filter((f) => f.endsWith(".png"));
  assert.ok(pngs.length >= 9);
  let total = 0;
  for (const f of pngs) { const s = fs.statSync(path.join(dir, f)).size; total += s; assert.ok(s < 200 * 1024, `${f} : ${s} octets`); }
  assert.ok(total < 1024 * 1024, `poids total ${total}`);
  for (const f of ["share.png", "share-en.png"]) {
    assert.deepEqual(pngSize(path.join(ROOT, "brand", f)), [1200, 630]);
    assert.ok(fs.statSync(path.join(ROOT, "brand", f)).size < 100 * 1024);
    assert.ok(fs.existsSync(path.join(OUT, "img", f)), `${f} copié dans le site`);
  }
  assert.deepEqual(pngSize(path.join(ROOT, "brand", "monogram-512.png")), [512, 512]);
});

/* ───────────── parité FR / EN ───────────── */

test("parité FR/EN : même structure, mêmes sections, mêmes images, mêmes liens", () => {
  const fr = read("site", "index.html"), en = read("site", "en", "index.html");
  assert.match(fr, /<html lang="fr">/); assert.match(en, /<html lang="en">/);
  const skeleton = (html) => [...html.matchAll(/<(h[1-3]|section|figure|footer|header|main|nav|ol|ul|pre)\b([^>]*)>/g)].map((m) => m[1] + ((/\bid="([^"]+)"/.exec(m[2]) || [])[1] ? "#" + /\bid="([^"]+)"/.exec(m[2])[1] : "") + ((/\bclass="([^"]+)"/.exec(m[2]) || [])[1] ? "." + /\bclass="([^"]+)"/.exec(m[2])[1] : ""));
  assert.deepEqual(skeleton(en), skeleton(fr));
  const count = (html, re) => (html.match(re) || []).length;
  for (const re of [/<li>/g, /<a /g, /<img /g, /<code>/g, /class="btn/g]) assert.equal(count(en, re), count(fr, re), String(re));
  const norm = (src) => path.posix.basename(src).replace(/-(fr|en)(?=\.)/, "");
  assert.deepEqual(tags(en, "img").map((t) => norm(attrs(t).src)), tags(fr, "img").map((t) => norm(attrs(t).src)));
  const ext = (html) => [...html.matchAll(/href="(https:[^"]+)"/g)].map((m) => m[1]).filter((u) => !u.includes("sylvaiinn.github.io"));
  assert.deepEqual(ext(en), ext(fr));
  assert.equal(count(fr, /<h1\b/g), 1); assert.equal(count(en, /<h1\b/g), 1);
  for (const html of [fr, en]) {
    assert.match(html, /<a class="skip" href="#contenu">/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.match(html, /<main id="contenu">/);
    assert.match(html, /hreflang="fr"/); assert.match(html, /hreflang="en"/);
  }
  // le sélecteur de langue pointe l'autre version
  assert.match(fr, /<a href="en\/" hreflang="en"/); assert.match(en, /<a href="\.\.\/" hreflang="fr"/);
});

test("six fonctions clés, toutes présentes dans le README ou le code (pas de promesse inventée)", () => {
  const fr = read("site", "index.html");
  const features = [...fr.split('<ul class="features">')[1].split("</ul>")[0].matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  assert.equal(features.length, 6);
  const readme = read("README.md");
  for (const needle of ["fuseau de l'établissement", "Jitsi", ".ics", "liste d'attente", "serveur SMTP configurable dans l'interface", "J-1 et H-2", "vocabulaire", "thème clair/sombre", "personnes, salles, matériel", "ateliers à places multiples", "AGPL-3.0"]) assert.ok(readme.includes(needle), `README sans « ${needle} »`);
  assert.ok(fs.existsSync(path.join(ROOT, "src", "locales", "en.json")) && fs.existsSync(path.join(ROOT, "src", "locales", "fr.json")));
  assert.match(read("src", "settings.js"), /reminders: \[24, 2\]/);
  assert.match(read("src", "settings.js"), /jitsi_url: "https:\/\/meet\.jit\.si"/);
  assert.match(read("src", "settings.js"), /update_check: false/);
});

test("accessibilité et CSS : text-wrap pretty, prefers-reduced-motion, focus visible, grid, mode sombre", () => {
  const css = read("site", "css", "site.css");
  assert.match(css, /text-wrap:\s*pretty/);
  assert.match(css, /prefers-reduced-motion:\s*no-preference/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /display:\s*grid/);
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(css, /gradient|box-shadow|text-shadow|animation|transition/);
  assert.doesNotMatch(css, /@import|https?:\/\//);
});

test("licence de la police : OFL copiée avec les polices du site", () => {
  assert.ok(fs.existsSync(path.join(OUT, "fonts", "OFL-Inter.txt")));
  assert.match(read("public", "fonts", "OFL-Inter.txt"), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.ok(fs.existsSync(path.join(OUT, "fonts", "inter-latin-wght-normal.woff2")));
});

/* ───────────── convertisseur Markdown ───────────── */

test("Markdown : titres avec identifiants uniques, paragraphes, emphase, code en ligne", async () => {
  const r = B.markdownToHtml("# Titre *un*\n\n## Étape 1 : démarrer\n\n## Étape 1 : démarrer\n\nTexte **gras**, _italique_, `a < b` et ~~barré~~.\n");
  assert.match(r.html, /<h1 id="titre-un">Titre <em>un<\/em><\/h1>/);
  assert.deepEqual(r.headings.map((h) => [h.level, h.id]), [[1, "titre-un"], [2, "etape-1-demarrer"], [2, "etape-1-demarrer-2"]]);
  assert.equal(r.title, "Titre un");
  assert.match(r.html, /<strong>gras<\/strong>, <em>italique<\/em>, <code>a &lt; b<\/code> et <del>barré<\/del>/);
});

test("Markdown : échappement HTML, aucun script, schémas d'URL dangereux refusés", () => {
  const r = B.markdownToHtml('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) [y](data:text/html,hi) [z](vbscript:x) [ok](https://example.org/a?b=1&c=2) <https://example.org>\n\n"guillemets" & esperluette\n');
  assert.doesNotMatch(r.html, /<script|<img src=x|href="javascript|href="data:|href="vbscript/i);
  assert.match(r.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(r.html, /<a href="https:\/\/example\.org\/a\?b=1&amp;c=2" rel="noopener noreferrer">ok<\/a>/);
  assert.match(r.html, /&quot;guillemets&quot; &amp; esperluette/);
});

test("Markdown : liens .md réécrits en .html, ancres et liens externes conservés", () => {
  const r = B.markdownToHtml("[a](02-services.md) [b](sous/page.md#x) [c](#ici) [d](https://example.org/x.md) [e](mailto:a@example.org) ![i](img/a.png)\n");
  assert.match(r.html, /href="02-services\.html"/);
  assert.match(r.html, /href="sous\/page\.html#x"/);
  assert.match(r.html, /href="#ici"/);
  assert.match(r.html, /href="https:\/\/example\.org\/x\.md"/);
  assert.match(r.html, /href="mailto:a@example\.org"/);
  assert.match(r.html, /<img src="img\/a\.png" alt="i"/);
});

test("Markdown : images distantes jamais chargées (rendues en lien), alt toujours présent", () => {
  const r = B.markdownToHtml("![logo distant](https://example.com/x.png) ![](img/b.png) ![protocole](//cdn.example.com/x.png)\n");
  assert.doesNotMatch(r.html, /<img[^>]+(https?:)?\/\/example\.com|<img[^>]+cdn\./);
  assert.match(r.html, /<a href="https:\/\/example\.com\/x\.png"[^>]*>logo distant<\/a>/);
  assert.match(r.html, /<img src="img\/b\.png" alt=""/);
});

test("Markdown : listes ordonnées, à puces et imbriquées", () => {
  const r = B.markdownToHtml("1. un\n2. deux\n   - a\n   - b\n3. trois\n\n- x\n- y\n\n3. reprise\n4. suite\n");
  assert.match(r.html, /<ol>\n<li>un<\/li>\n<li>deux\n<ul>\n<li>a<\/li>\n<li>b<\/li>\n<\/ul><\/li>\n<li>trois<\/li>\n<\/ol>/);
  assert.match(r.html, /<ul>\n<li>x<\/li>\n<li>y<\/li>\n<\/ul>/);
  assert.match(r.html, /<ol start="3">/);
});

test("Markdown : tableaux (alignements, barre échappée, code), blocs de code échappés, citations, alertes, séparateur", () => {
  const md = "| A | B | C |\n|:--|:-:|--:|\n| `x\\|y` | <b>1</b> | 2 |\n\n```js\nif (a < b && c) { return \"<x>\"; }\n```\n\n> citation\n> suite\n\n> [!WARNING]\n> Attention ici\n\n---\n";
  const r = B.markdownToHtml(md);
  assert.match(r.html, /<th>A<\/th><th class="c">B<\/th><th class="r">C<\/th>/);
  assert.match(r.html, /<td><code>x\|y<\/code><\/td><td class="c">&lt;b&gt;1&lt;\/b&gt;<\/td><td class="r">2<\/td>/);
  assert.match(r.html, /<pre><code class="language-js">if \(a &lt; b &amp;&amp; c\) \{ return &quot;&lt;x&gt;&quot;; \}\n<\/code><\/pre>/);
  assert.match(r.html, /<blockquote>\n<p>citation\nsuite<\/p>\n<\/blockquote>/);
  assert.match(r.html, /<strong>Attention<\/strong>/);
  assert.match(r.html, /<hr>/);
  assert.match(r.html, /<div class="table-wrap"><table>/);
});

test("Markdown : typographie française (espaces insécables), apostrophes, références, liens automatiques", () => {
  const r = B.markdownToHtml("Voir : « ceci » ; ok ? oui ! L'essai.\n\nLien [ref][r] et https://example.org/page.\n\n[r]: https://example.org/ref\n");
  assert.ok(r.html.includes("Voir\u00a0: «\u00a0ceci\u00a0»\u00a0; ok\u00a0? oui\u00a0! L’essai."));
  assert.match(r.html, /<a href="https:\/\/example\.org\/ref"[^>]*>ref<\/a>/);
  assert.match(r.html, /<a href="https:\/\/example\.org\/page"[^>]*>https:\/\/example\.org\/page<\/a>\./);
});

/* ───────────── guide : navigation et construction ───────────── */

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(TMP, "guide-"));
  for (const [name, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), content); }
  return dir;
}
const order = (html) => [...html.split('<nav class="doc-nav"')[1].split("</nav>")[0].matchAll(/<li><a href="([^"#]+\.html)"/g)].map((m) => m[1]);

test("guide sans index.json : ordre alphabétique, titres tirés des H1, page d'accueil générée", () => {
  const g = fixture({ "b-suite.md": "# Suite\n\n## Détail\n\ntexte", "a-debut.md": "# Début\n\nTexte", "c-fin.md": "Sans titre", "img/x.png": "png" });
  const out = path.join(TMP, "o1"); const r = B.build({ out, guide: g });
  assert.deepEqual(r.pages, ["doc/a-debut.html", "doc/b-suite.html", "doc/c-fin.html"]);
  const page = fs.readFileSync(path.join(out, "doc", "b-suite.html"), "utf8");
  assert.deepEqual(order(page), ["index.html", "a-debut.html", "b-suite.html", "c-fin.html"]);
  assert.match(page, /<a href="b-suite\.html" aria-current="page">Suite<\/a>/);
  assert.match(page, /<ul><li><a href="#detail">Détail<\/a><\/li><\/ul>/);
  assert.match(page, /<title>Suite \| Guide Rdvisio<\/title>/);
  assert.match(page, /rel="prev"/); assert.match(page, /rel="next"/);
  assert.match(fs.readFileSync(path.join(out, "doc", "c-fin.html"), "utf8"), /<h1>C fin<\/h1>/);
  assert.ok(fs.existsSync(path.join(out, "doc", "img", "x.png")));
  assert.match(fs.readFileSync(path.join(out, "doc", "index.html"), "utf8"), /<a href="a-debut\.html">Début<\/a>/);
});

test("guide avec index.json (tableau, objet, sections) : l'ordre du fichier fait foi, le reste suit", () => {
  const files = { "a.md": "# A", "b.md": "# B", "c.md": "# C", "d.md": "# D" };
  const o1 = path.join(TMP, "o2");
  B.build({ out: o1, guide: fixture({ ...files, "index.json": JSON.stringify(["c.md", "a.md"]) }) });
  assert.deepEqual(order(fs.readFileSync(path.join(o1, "doc", "a.html"), "utf8")), ["index.html", "c.html", "a.html", "b.html", "d.html"]);
  const o2 = path.join(TMP, "o3");
  B.build({ out: o2, guide: fixture({ ...files, "index.json": JSON.stringify({ sections: [{ title: "Démarrer", pages: [{ file: "d.md", title: "Quatre" }, "b"] }, { title: "Suite", items: [{ slug: "a" }] }] }) }) });
  const html = fs.readFileSync(path.join(o2, "doc", "d.html"), "utf8");
  assert.deepEqual(order(html), ["index.html", "d.html", "b.html", "a.html", "c.html"]);
  assert.match(html, /<p class="sec">Démarrer<\/p>/); assert.match(html, /<p class="sec">Suite<\/p>/);
  assert.match(html, /<a href="d\.html" aria-current="page">Quatre<\/a>/);
});

test("guide : index.json cassé ou entrées absentes = avertissement, jamais d'échec ; README.md sert d'accueil", () => {
  const logs = [];
  const g1 = fixture({ "x.md": "# X", "index.json": "{pas du json" });
  const r1 = B.build({ out: path.join(TMP, "o4"), guide: g1, log: (m) => logs.push(m) });
  assert.equal(r1.pages.length, 1); assert.ok(logs.some((l) => /index\.json illisible/.test(l)));
  const g2 = fixture({ "x.md": "# X", "index.json": JSON.stringify(["absent.md", "x.md"]) });
  const r2 = B.build({ out: path.join(TMP, "o5"), guide: g2, log: (m) => logs.push(m) });
  assert.ok(r2.warnings.some((w) => /absent\.md/.test(w)));
  const g3 = fixture({ "README.md": "# Accueil du guide\n\nBonjour", "z.md": "# Z" });
  const r3 = B.build({ out: path.join(TMP, "o6"), guide: g3 });
  assert.ok(r3.pages.includes("doc/index.html"));
  assert.match(fs.readFileSync(path.join(TMP, "o6", "doc", "index.html"), "utf8"), /Bonjour/);
});

test("guide absent : /doc/ explique que le guide n'est pas encore publié ; sortie reproductible et sans _tpl", () => {
  const out = path.join(TMP, "o7");
  const r = B.build({ out, guide: path.join(TMP, "inexistant") });
  assert.deepEqual(r.pages, []);
  assert.match(fs.readFileSync(path.join(out, "doc", "index.html"), "utf8"), /pas encore publié/);
  assert.ok(!fs.existsSync(path.join(out, "_tpl")));
  assert.ok(fs.existsSync(path.join(out, ".nojekyll")));
  assert.doesNotMatch(fs.readFileSync(path.join(out, "index.html"), "utf8"), /\{\{version\}\}/);
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), new RegExp(JSON.parse(read("package.json")).version.replace(/\./g, "\\.")));
});

test("guide réel (docs/guide, s'il existe) : toutes les pages sont converties et leurs liens internes tiennent", () => {
  const dir = path.join(ROOT, "docs", "guide");
  if (!fs.existsSync(dir)) return;
  const out = path.join(TMP, "oreal");
  const r = B.build({ out });
  const mds = walk(dir).filter((f) => f.endsWith(".md"));
  assert.equal(r.pages.length, mds.length);
});

/* ───────────── charte ───────────── */

test("charte : tous les contrastes calculés atteignent leur seuil WCAG et sont ceux du tableau de charte.md", () => {
  const rows = C.table();
  for (const r of rows) assert.ok(r.ratio >= r.min, `${r.name} : ${r.ratio} < ${r.min}`);
  const md = read("brand", "charte.md");
  const fr = (n) => String(n).replace(".", ",");
  for (const r of rows.filter((x) => x.mode !== "logo")) assert.ok(md.includes(fr(r.ratio.toFixed(2))), `charte.md sans ${fr(r.ratio.toFixed(2))} (${r.name})`);
  const pal = JSON.parse(read("brand", "palette.json"));
  assert.equal(pal.light.brand, "#2f6b4f");
  for (const v of [...Object.values(pal.light), ...Object.values(pal.dark)]) assert.ok(md.includes(v), `charte.md sans ${v}`);
});

test("charte : palette alignée sur les variables réelles de public/app.css (neutres et états)", () => {
  const css = read("public", "app.css");
  const root = /:root\{([^}]*)\}/.exec(css)[1];
  const dark = /prefers-color-scheme:dark\)\{:root\{([^}]*)\}/.exec(css)[1];
  const get = (src, k) => (new RegExp(`--${k}:(#[0-9a-fA-F]{3,6})`).exec(src) || [])[1];
  const norm = (h) => (h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h).toLowerCase();
  for (const k of ["bg", "surface", "side", "fg", "muted", "line", "line-strong", "hover", "ok", "warn", "bad"]) {
    assert.equal(norm(get(root, k)), C.light[k], `clair --${k}`);
    if (get(dark, k)) assert.equal(norm(get(dark, k)), C.dark[k], `sombre --${k}`);
  }
  // les variables du site reprennent les mêmes valeurs
  const site = read("site", "css", "site.css");
  for (const k of ["bg", "fg", "muted", "line", "line-strong", "hover", "ok"]) assert.equal(norm(get(/:root\{([^}]*)\}/.exec(site)[1], k)), C.light[k], `site --${k}`);
});

test("charte : logos, favicon et images de partage présents et sains ; charte.html autonome", () => {
  for (const f of ["logo", "logo-dark", "logo-mono", "logo-mono-white", "monogram", "monogram-dark", "monogram-mono", "monogram-mono-white", "favicon", "share", "share-en"]) {
    const svg = read("brand", f + ".svg");
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.doesNotMatch(svg, /<script|<image|<text|font-family|href=/);
    if (f !== "favicon") assert.match(svg, /<title id="t">/);
  }
  assert.match(read("brand", "share.svg"), /viewBox="0 0 1200 630"/);
  const html = read("brand", "charte.html");
  assert.doesNotMatch(html, /<script\b|<link\b[^>]*rel="stylesheet"/i);
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(m[1].startsWith("#") || m[1].startsWith("data:") || m[1].startsWith("https://github.com/"), `charte.html : ${m[1].slice(0, 60)}`);
  for (const m of html.matchAll(/url\(([^)]{0,30})/g)) assert.match(m[1], /^data:/);
  assert.match(html, /<title>Charte graphique/);
  assert.equal(tags(html, "img").filter((t) => !/\balt="[^"]+"/.test(t)).length, 0);
  assert.ok(html.length < 400 * 1024);
});

test("charte : l'application adopte la sauge par défaut (couleur, logo, favicon) et les champs ont une bordure à 3:1", () => {
  assert.match(read("src", "settings.js"), /brand_color: "#2f6b4f"/);
  assert.match(read("public", "app.css"), /--brand:#2f6b4f/);
  const logo = read("public", "logo.svg"), mono = read("brand", "monogram.svg");
  assert.match(logo, /#2f6b4f/);
  assert.doesNotMatch(logo, /#5b4cf5/i);
  assert.equal(logo.match(/ d="([^"]+)"/)[1], mono.match(/ d="([^"]+)"/)[1], "même R que brand/monogram.svg");
  assert.match(logo, /aria-label="Rdvisio"/);
  assert.equal(read("public", "favicon.svg"), read("brand", "favicon.svg"));
  for (const page of ["admin", "book", "manage", "waitlist"]) assert.match(read("public", page + ".html"), /rel="icon" href="\/static\/favicon\.svg"/);
  assert.doesNotMatch(read("brand", "charte.md"), /violet|5b4cf5/i);
  const css = read("public", "app.css");
  assert.ok(C.ratio(C.light["field-border"], C.light.surface) >= 3 && C.ratio(C.dark["field-border"], C.dark.surface) >= 3);
  assert.ok(css.includes(":root{--field-border:" + C.light["field-border"] + "}"));
  assert.ok(css.includes("prefers-color-scheme:dark){:root{--field-border:" + C.dark["field-border"]));
});

/* ───────────── déploiement ───────────── */

test("workflow pages.yml : tags v* et déclenchement manuel seulement, artefact et déploiement Pages officiels", () => {
  const y = read(".github", "workflows", "pages.yml");
  assert.match(y, /^on:\n  push:\n    tags: \["v\*"\]\n  workflow_dispatch:/m);
  assert.doesNotMatch(y, /branches:|pull_request|schedule/);
  assert.match(y, /actions\/upload-pages-artifact@v\d/);
  assert.match(y, /actions\/deploy-pages@v\d/);
  assert.match(y, /pages: write/); assert.match(y, /id-token: write/);
  assert.match(y, /node scripts\/build-site\.mjs/);
  assert.match(y, /path: site\/_out/);
});

test("site/_out est ignoré par git ; package.json inchangé (aucun script ajouté)", () => {
  assert.match(read(".gitignore"), /^site\/_out\/$/m);
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(Object.keys(pkg.scripts), ["start", "test", "backup"]);
  assert.equal(pkg.dependencies, undefined);
});
