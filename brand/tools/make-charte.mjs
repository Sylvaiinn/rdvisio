// Génère brand/charte.html (page unique, autonome : CSS, police latin et images en ligne) depuis brand/charte.md,
// brand/palette.json et les SVG de brand/. Usage : node brand/tools/make-charte.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { markdownToHtml, esc } from "../../scripts/build-site.mjs";

const B = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const R = path.join(B, "..");
const rd = (...p) => fs.readFileSync(path.join(B, ...p), "utf8");
const dataSvg = (f) => "data:image/svg+xml;base64," + Buffer.from(rd(f)).toString("base64");
const palette = JSON.parse(rd("palette.json"));
const md = markdownToHtml(rd("charte.md"), { mdLinks: false });
const font = fs.readFileSync(path.join(R, "public", "fonts", "inter-latin-wght-normal.woff2")).toString("base64");
const css = fs.readFileSync(path.join(R, "site", "css", "site.css"), "utf8").split("\n").filter((l) => !l.startsWith("@font-face")).join("\n");

const extra = `
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:var(--s4);margin:var(--s5) 0}
.card{border:1px solid var(--line-strong);border-radius:var(--r-card);overflow:hidden;background:var(--surface)}
.card .stage{display:flex;align-items:center;justify-content:center;min-height:7rem;padding:var(--s4)}
.card .stage img{max-width:100%;height:auto;border:0;border-radius:0}
.card .stage.dark{background:#161615}.card .stage.sage{background:#2f6b4f}.card .stage.sand{background:#e4ece6}
.card p{margin:0;padding:var(--s2) var(--s3);border-top:1px solid var(--line);font-size:.85rem;color:var(--muted)}
.sw{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:var(--s3);margin:var(--s4) 0}
.sw div{border:1px solid var(--line-strong);border-radius:var(--r);overflow:hidden;font-size:.8rem}
.sw b{display:block;height:3.2rem}
.sw span{display:block;padding:var(--s1) var(--s2);color:var(--fg);background:var(--surface)}
.sw code{background:none;padding:0}
.spec p{margin:0 0 var(--s2)}.sp1{font-weight:600;font-size:2rem;letter-spacing:-.03em;line-height:1.2}.sp2{font-weight:500}
.site-head .wrap.page-head{display:block;padding-block:var(--s5) var(--s2)}
.shot{margin-bottom:var(--s5)}
.page-head img{height:48px;width:auto;display:block}
.toc{display:flex;flex-wrap:wrap;gap:0 var(--s4);padding:0;margin:var(--s3) 0 0;list-style:none}
.toc a{display:inline-flex;align-items:center;min-height:44px}
.prose{max-width:none}.prose>*:not(.cards,.sw,.spec,.table-wrap,pre){max-width:46rem}
`;

let n = 0; const rules = [];
const sw = (set) => `<div class="sw">${Object.entries(set).map(([k, v]) => { const c = `c${n++}`; rules.push(`.${c}{background:${v}}`); return `<div><b class="${c}"></b><span><code>--${esc(k)}</code><br><code>${esc(v)}</code></span></div>`; }).join("")}</div>`;
const card = (src, alt, cls, label) => `<div class="card"><div class="stage ${cls}"><img src="${dataSvg(src)}" alt="${esc(alt)}" width="${src.startsWith("monogram") || src === "favicon.svg" ? 72 : 170}"></div><p>${esc(label)}</p></div>`;

const logos = `<div class="cards">
${card("logo.svg", "Logo par défaut : monogramme sauge avec un R blanc, logotype Rdvisio en encre", "", "logo.svg (fond clair)")}
${card("logo-dark.svg", "Logo pour fond sombre : monogramme sauge clair avec un R encre, logotype clair", "dark", "logo-dark.svg (fond sombre)")}
${card("logo-mono.svg", "Logo monochrome encre, R évidé", "sand", "logo-mono.svg (une couleur, encre)")}
${card("logo-mono-white.svg", "Logo monochrome blanc, R évidé, sur fond sauge", "sage", "logo-mono-white.svg (une couleur, blanc)")}
${card("monogram.svg", "Monogramme seul, clair", "", "monogram.svg")}
${card("monogram-dark.svg", "Monogramme seul, sombre", "dark", "monogram-dark.svg")}
${card("favicon.svg", "Favicon : monogramme sauge au trait épais", "", "favicon.svg")}
</div>
<figure class="shot"><img src="${dataSvg("share.svg")}" alt="Image de partage 1200 par 630 : fond encre sombre, monogramme et logotype Rdvisio, titre « Vos rendez-vous, sur votre serveur. »" width="1200" height="630"><figcaption>Image de partage (share.svg, share.png).</figcaption></figure>`;
const colors = `<h3>Clair</h3>${sw(palette.light)}<h3>Sombre</h3>${sw(palette.dark)}<h3>Sauge</h3>${sw(palette.sage)}`;
const specimen = `<div class="spec"><p class="sp1">Vos rendez-vous, sur votre serveur.</p><p class="sp2">Inter 500 : libellés, navigation, légendes.</p><p>Inter 400 : texte courant, 16 px sur 1,65. Aa Bb Cc 0123456789 éèêàç œ « » ’ €</p></div>`;

let body = md.html;
const after = (id, extraHtml) => { body = body.replace(new RegExp(`(<h2 id="${id}">[\\s\\S]*?</h2>)`), `$1\n${extraHtml}`); };
after("logo", logos); after("couleurs", colors); after("typographie", specimen);
const toc = md.headings.filter((h) => h.level === 2).map((h) => `<li><a href="#${h.id}">${esc(h.text)}</a></li>`).join("");

const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Charte graphique | Rdvisio</title>
<meta name="description" content="Charte graphique de Rdvisio : logo, couleurs, typographie, espacements, ton éditorial, règles d’usage.">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${dataSvg("favicon.svg")}" type="image/svg+xml">
<style>
@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,${font}) format("woff2")}
${css}
${extra}
${rules.join("\n")}
</style>
</head>
<body>
<a class="skip" href="#contenu">Aller au contenu</a>
<header class="site-head"><div class="wrap page-head">
<img src="${dataSvg("logo.svg")}" alt="Rdvisio" width="170" height="48">
<nav aria-label="Sections"><ul class="toc">${toc}</ul></nav>
</div></header>
<main id="contenu"><div class="wrap"><article class="prose">
${body}
</article></div></main>
<footer class="site-foot"><div class="wrap"><div><p>Page autonome : aucune ressource externe. Source : <code>brand/charte.md</code>, générée par <code>node brand/tools/make-charte.mjs</code>.</p></div></div></footer>
</body>
</html>
`;
fs.writeFileSync(path.join(B, "charte.html"), html);
console.log("brand/charte.html", (html.length / 1024).toFixed(0), "Ko");
