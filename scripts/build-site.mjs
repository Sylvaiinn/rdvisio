#!/usr/bin/env node
// Génère le site statique dans site/_out/ (zéro dépendance, Node 22+).
//
//   node scripts/build-site.mjs [--out site/_out] [--guide docs/guide]
//
// 1. copie site/ (sauf _tpl, _out et tout ce qui commence par « _ ») et remplace {{version}} par celle de package.json ;
// 2. ajoute les ressources de la charte (brand/ : logos, favicon, images de partage, charte.html) et les polices (public/fonts) ;
// 3. convertit docs/guide/**/*.md en pages HTML habillées du gabarit site/_tpl/doc.html, servies sous /doc/ ;
//    la navigation latérale vient de docs/guide/index.json s'il existe, sinon de l'ordre alphabétique des fichiers ;
// 4. tous les liens du site sont relatifs (GitHub Pages sert le dépôt sous /rdvisio/).
//
// Formats acceptés pour docs/guide/index.json (tolérant, l'ordre du fichier fait foi) :
//   ["a.md", "b.md"]
//   [{ "file": "a.md", "title": "Titre", "section": "Démarrer" }]
//   { "pages": [ … ] }  ou  { "sections": [{ "title": "Démarrer", "pages": [ … ] }] }
// Une entrée peut être une chaîne ou un objet avec file | path | page | href | slug (slug + « .md »), et title | label | name.
// Un objet sans fichier mais avec des enfants (items | pages | children) ouvre une section.
//
// Le convertisseur Markdown est minimal et volontairement strict : tout HTML brut est échappé, aucun script,
// aucune image distante (rendue comme lien), schémas d'URL limités à http, https, mailto et aux liens relatifs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "..");

/* ───────────────────────────── utilitaires ───────────────────────────── */

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function slugify(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&[a-z#0-9]+;/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section";
}

const plain = (html) => html.replace(/<[^>]*>/g, "").trim(); // texte d'un fragment déjà échappé

function safeUrl(u) {
  const raw = String(u).trim();
  const probe = raw.replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(probe);
  if (m && !["http", "https", "mailto"].includes(m[1].toLowerCase())) return null;
  if (/^\/\//.test(probe)) return null; // pas d'URL « protocole relatif » : ressource externe potentielle
  return raw;
}
const isExternal = (u) => /^(https?:)?\/\//i.test(u.trim());

/* ───────────────────────── convertisseur Markdown ─────────────────────── */

const ALERTS = { NOTE: "Remarque", TIP: "Astuce", IMPORTANT: "Important", WARNING: "Attention", CAUTION: "Danger" };

/** Options : { mdLinks: true } réécrit les liens vers des .md en .html ; { baseHeading } non utilisé. Retourne { html, headings, title }. */
export function markdownToHtml(src, opts = {}) {
  const refs = new Map();
  const headings = [];
  const usedIds = new Map();
  let text = String(src).replace(/\r\n?/g, "\n").replace(/\t/g, "    ");

  // définitions de références : [id]: url "titre"
  text = text.replace(/^ {0,3}\[([^\]\n]+)\]:\s*(\S+)(?:\s+["'(](.*?)["')])?\s*$/gm, (_, id, url, title) => { refs.set(id.toLowerCase(), { url: url.replace(/^<|>$/g, ""), title }); return ""; });

  const uniqueId = (base) => { const n = usedIds.get(base) || 0; usedIds.set(base, n + 1); return n ? `${base}-${n + 1}` : base; };

  function href(u) {
    const s = safeUrl(u);
    if (s === null) return null;
    if (opts.mdLinks !== false && !isExternal(s) && !/^(mailto:|#)/i.test(s)) return s.replace(/\.md(?=$|[#?])/i, ".html");
    return s;
  }

  /* inline */
  function inline(s) {
    const slots = [];
    const hold = (html) => { slots.push(html); return `\u0000${slots.length - 1}\u0000`; };
    // échappements \*
    s = s.replace(/\\([\\`*_{}\[\]()#+\-.!|<>~])/g, (_, c) => hold(esc(c)));
    // code
    s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, code) => hold(`<code>${esc(code.replace(/^ (.*) $/, "$1"))}</code>`));
    // images puis liens ; le texte est traité récursivement
    const linkRe = /(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|[^\s)]*)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g;
    s = s.replace(linkRe, (_, bang, label, url, t1, t2) => hold(renderLink(bang === "!", label, url.replace(/^<|>$/g, ""), t1 ?? t2)));
    s = s.replace(/(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\[([^\]]*)\]/g, (all, bang, label, id) => {
      const r = refs.get((id || label).toLowerCase()); return r ? hold(renderLink(bang === "!", label, r.url, r.title)) : all;
    });
    // liens automatiques <https://…> et adresses nues
    s = s.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (_, u) => hold(renderLink(false, u, u, undefined, true)));
    s = s.replace(/(^|[\s(])((?:https?:\/\/)[^\s<>()]+[^\s<>().,;:!?'"])/g, (_, pre, u) => pre + hold(renderLink(false, u, u, undefined, true)));
    s = esc(s);
    s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1<strong>$2</strong>")
      .replace(/(^|[^\w*])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/(^|[^\w])_(?=[^\s_])([\s\S]*?[^\s_])_(?!\w)/g, "$1<em>$2</em>")
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
    s = s.replace(/( {2,}|\\)\n/g, "<br>\n").replace(/&#39;/g, "’");
    if (opts.fr !== false) s = s.replace(/ ([:;?!»])/g, "\u00a0$1").replace(/« /g, "«\u00a0"); // typographie française
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[+i]);
  }

  function renderLink(isImg, label, url, title, literal = false) {
    const h = href(url);
    const t = title ? ` title="${esc(title)}"` : "";
    if (isImg) {
      const alt = plain(inline(label)); // déjà échappé par inline()
      if (h === null) return alt;
      if (isExternal(h)) return `<a href="${esc(h)}" rel="noopener noreferrer">${alt || esc(h)}</a>`; // aucune image distante
      return `<img src="${esc(h)}" alt="${alt}"${t} loading="lazy" decoding="async">`;
    }
    const lab = literal ? esc(label) : inline(label);
    if (h === null) return lab;
    const ext = isExternal(h) ? ' rel="noopener noreferrer"' : "";
    return `<a href="${esc(h)}"${t}${ext}>${lab}</a>`;
  }

  /* blocs */
  const isFence = (l) => /^ {0,3}(```|~~~)/.test(l);
  const isHr = (l) => /^ {0,3}([-*_])( *\1){2,} *$/.test(l);
  const isHeading = (l) => /^ {0,3}#{1,6}(\s|$)/.test(l);
  const isQuote = (l) => /^ {0,3}>/.test(l);
  const listMarker = (l) => /^( *)([-*+]|\d{1,9}[.)])( +|$)/.exec(l);
  const isTableSep = (l) => l.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l);
  const startsTable = (lines, i) => i + 1 < lines.length && lines[i].includes("|") && isTableSep(lines[i + 1]);

  function splitRow(line) {
    const cells = []; let cur = ""; let inCode = false;
    const l = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (c === "\\" && l[i + 1] === "|") { cur += "|"; i++; continue; }
      if (c === "`") inCode = !inCode;
      if (c === "|" && !inCode) { cells.push(cur.trim()); cur = ""; } else cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function blocks(lines, tight = false) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      if (isFence(line)) {
        const m = /^( {0,3})(```|~~~)\s*([^\s`]*)/.exec(line);
        const indent = m[1].length, fence = m[2];
        const body = []; i++;
        while (i < lines.length && !new RegExp(`^ {0,3}${fence}\\s*$`).test(lines[i])) { body.push(lines[i].slice(Math.min(indent, lines[i].length - lines[i].trimStart().length))); i++; }
        i++;
        const lang = m[3].replace(/[^\w+-]/g, "");
        out.push(`<pre><code${lang ? ` class="language-${lang}"` : ""}>${esc(body.join("\n"))}\n</code></pre>`);
        continue;
      }
      if (/^ {4}\S/.test(line) && !tight) { // code indenté
        const body = [];
        while (i < lines.length && (/^ {4}/.test(lines[i]) || !lines[i].trim())) { body.push(lines[i].slice(4)); i++; }
        while (body.length && !body[body.length - 1].trim()) body.pop();
        out.push(`<pre><code>${esc(body.join("\n"))}\n</code></pre>`);
        continue;
      }
      const hm = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
      if (hm) {
        const level = hm[1].length, html = inline(hm[2]);
        const id = uniqueId(slugify(plain(html)));
        headings.push({ level, id, text: plain(html) });
        out.push(`<h${level} id="${id}">${html}${level > 1 ? ` <a class="anchor" href="#${id}" aria-label="Lien vers cette section">#</a>` : ""}</h${level}>`);
        i++; continue;
      }
      if (isHr(line)) { out.push("<hr>"); i++; continue; }

      if (isQuote(line)) {
        const q = [];
        while (i < lines.length && isQuote(lines[i])) { q.push(lines[i].replace(/^ {0,3}> ?/, "")); i++; }
        let inner = blocks(q);
        const am = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n?/.exec(q.join("\n").trim());
        if (am) { inner = blocks(q.join("\n").trim().slice(am[0].length).split("\n")); inner = `<p><strong>${ALERTS[am[1]]}</strong></p>\n${inner}`; }
        out.push(`<blockquote>\n${inner}\n</blockquote>`);
        continue;
      }

      if (startsTable(lines, i)) {
        const head = splitRow(lines[i]);
        const aligns = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "c" : /-:$/.test(c) ? "r" : ""));
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|") && !isFence(lines[i])) { rows.push(splitRow(lines[i])); i++; }
        const cell = (tag, c, k) => `<${tag}${aligns[k] ? ` class="${aligns[k]}"` : ""}>${inline(c || "")}</${tag}>`;
        out.push(`<div class="table-wrap"><table>\n<thead><tr>${head.map((c, k) => cell("th", c, k)).join("")}</tr></thead>\n<tbody>\n${rows.map((r) => `<tr>${head.map((_, k) => cell("td", r[k], k)).join("")}</tr>`).join("\n")}\n</tbody>\n</table></div>`);
        continue;
      }

      const lm = listMarker(line);
      if (lm) {
        const ordered = /\d/.test(lm[2]);
        const baseIndent = lm[1].length;
        const start = ordered ? parseInt(lm[2], 10) : 1;
        const items = [];
        let loose = false;
        while (i < lines.length) {
          const m = listMarker(lines[i]);
          if (!m || m[1].length !== baseIndent || /\d/.test(m[2]) !== ordered) break;
          const contentCol = m[0].length;
          const first = lines[i].slice(contentCol);
          const body = [first];
          i++;
          while (i < lines.length) {
            const l = lines[i];
            if (!l.trim()) { // ligne vide : l'item continue seulement si la suite est indentée
              let j = i; while (j < lines.length && !lines[j].trim()) j++;
              if (j < lines.length && lines[j].search(/\S/) >= contentCol) { loose = true; for (; i < j; i++) body.push(""); continue; }
              break;
            }
            const ind = l.search(/\S/);
            if (ind >= contentCol) { body.push(l.slice(contentCol)); i++; continue; }
            if (listMarker(l) && ind > baseIndent) { body.push(l.slice(Math.min(ind, contentCol))); i++; continue; } // sous-liste mal indentée
            if (listMarker(l) || isHeading(l) || isFence(l) || isHr(l) || isQuote(l)) break;
            body.push(l.trim()); i++; // continuation paresseuse
          }
          items.push(body);
          while (i < lines.length && !lines[i].trim() && i + 1 < lines.length && listMarker(lines[i + 1]) && listMarker(lines[i + 1])[1].length === baseIndent) i++;
        }
        const li = items.map((b) => {
          const isLoose = loose && b.some((x) => !x.trim());
          const inner = blocks(b, true).replace(isLoose ? /$^/ : /^<p>([\s\S]*?)<\/p>(\n|$)/, "$1$2");
          return `<li>${inner}</li>`;
        });
        out.push(`<${ordered ? "ol" : "ul"}${ordered && start !== 1 ? ` start="${start}"` : ""}>\n${li.join("\n")}\n</${ordered ? "ol" : "ul"}>`);
        continue;
      }

      // paragraphe
      const p = [line]; i++;
      while (i < lines.length && lines[i].trim() && !isFence(lines[i]) && !isHeading(lines[i]) && !isHr(lines[i]) && !isQuote(lines[i]) && !listMarker(lines[i]) && !startsTable(lines, i)) { p.push(lines[i]); i++; }
      const joined = p.map((l, k) => (k < p.length - 1 ? l : l.replace(/\s+$/, ""))).join("\n").replace(/^ +/gm, "");
      out.push(`<p>${inline(joined)}</p>`);
    }
    return out.join("\n");
  }

  // front matter simple
  let meta = {};
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) { for (const l of fm[1].split("\n")) { const m = /^([\w-]+):\s*(.*)$/.exec(l); if (m) meta[m[1]] = m[2].replace(/^["']|["']$/g, ""); } text = text.slice(fm[0].length); }

  const html = blocks(text.split("\n"));
  const h1 = headings.find((h) => h.level === 1);
  return { html, headings, title: meta.title || (h1 && h1.text) || "", meta, hasH1: !!h1 };
}

/* ───────────────────────────── guide : index ───────────────────────────── */

function walk(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "fr"))) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base)); else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

/** Aplatit index.json en [{ file, title?, section? }] (voir l'en-tête du fichier pour les formats acceptés). */
export function flattenIndex(json) {
  const res = [];
  const fileOf = (o) => {
    let f = o.file || o.path || o.page || o.href || o.slug;
    if (!f) return null;
    f = String(f).replace(/^\.?\//, "").split("#")[0].replace(/\.html$/i, ".md");
    return /\.md$/i.test(f) ? f : f + ".md";
  };
  const visit = (node, section) => {
    if (Array.isArray(node)) { for (const n of node) visit(n, section); return; }
    if (typeof node === "string") { res.push({ file: fileOf({ file: node }), section }); return; }
    if (!node || typeof node !== "object") return;
    const kids = node.sections || node.items || node.pages || node.children;
    const f = fileOf(node);
    const title = node.title || node.label || node.name;
    if (f) res.push({ file: f, title, section });
    else if (kids) visit(kids, title || section);
    if (f && kids && !node.sections) visit(kids, section);
  };
  visit(json, undefined);
  return res.filter((r) => r.file);
}

export function loadGuide(guideDir) {
  const files = walk(guideDir);
  const md = files.filter((f) => /\.md$/i.test(f));
  const assets = files.filter((f) => !/\.md$/i.test(f) && f !== "index.json");
  let order = []; const warnings = [];
  const idxPath = path.join(guideDir, "index.json");
  if (fs.existsSync(idxPath)) {
    try { order = flattenIndex(JSON.parse(fs.readFileSync(idxPath, "utf8"))); }
    catch (e) { warnings.push(`index.json illisible (${e.message}) : ordre alphabétique`); }
  }
  const known = new Set(md);
  const listed = []; const seen = new Set();
  for (const o of order) {
    if (!known.has(o.file)) { warnings.push(`index.json : « ${o.file} » introuvable`); continue; }
    if (!seen.has(o.file)) { seen.add(o.file); listed.push(o); }
  }
  for (const f of md) if (!seen.has(f)) { seen.add(f); listed.push({ file: f }); }
  const pages = listed.map((o) => {
    const { html, headings, title, hasH1 } = markdownToHtml(fs.readFileSync(path.join(guideDir, o.file), "utf8"));
    const stem = path.basename(o.file, path.extname(o.file));
    const asIndex = o.file === "README.md" && !known.has("index.md");
    const t = o.title || title || stem.replace(/^\d+[-_.]\s*/, "").replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
    return { file: o.file, out: asIndex ? "index.html" : o.file.replace(/\.md$/i, ".html"), title: t, section: o.section, html, headings, hasH1 };
  });
  return { pages, assets, warnings };
}

/* ───────────────────────────── construction ────────────────────────────── */

const rel = (from, to) => { const r = path.posix.relative(path.posix.dirname(from), to); return r || path.posix.basename(to); };

function copyDir(src, dst, skip = () => false) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyDir(s, d, skip); } else fs.copyFileSync(s, d);
  }
}

function navHtml(pages, current, fromOut) {
  const link = (p) => `<a href="${esc(rel(fromOut, "doc/" + p.out))}"${p === current ? ' aria-current="page"' : ""}>${esc(p.title)}</a>`;
  let html = ""; let open = false; let lastSection;
  const close = () => { if (open) { html += "</ul>\n"; open = false; } };
  for (const p of pages) {
    if (p.section !== lastSection || !open) { close(); if (p.section) html += `<p class="sec">${esc(p.section)}</p>\n`; html += "<ul>\n"; open = true; lastSection = p.section; }
    html += `<li>${link(p)}`;
    if (p === current) {
      const hs = p.headings.filter((h) => h.level === 2);
      if (hs.length) html += `\n<ul>${hs.map((h) => `<li><a href="#${h.id}">${esc(h.text)}</a></li>`).join("")}</ul>\n`;
    }
    html += "</li>\n";
  }
  close();
  return html;
}

export function build({ out = path.join(REPO, "site", "_out"), guide = path.join(REPO, "docs", "guide"), log = () => {} } = {}) {
  const site = path.join(REPO, "site");
  const version = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")).version;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  copyDir(site, out, (n) => n.startsWith("_") || n.startsWith("."));

  // ressources de la charte et polices
  const put = (from, to) => { fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true }); fs.copyFileSync(path.join(REPO, from), path.join(out, to)); };
  for (const f of ["logo.svg", "logo-dark.svg", "share.svg", "share-en.svg"]) put(`brand/${f}`, `img/${f}`);
  for (const f of ["share.png", "share-en.png"]) put(`brand/${f}`, `img/${f}`);
  put("brand/favicon.svg", "favicon.svg");
  put("brand/charte.html", "charte.html");
  fs.mkdirSync(path.join(out, "fonts"), { recursive: true });
  copyDir(path.join(REPO, "public", "fonts"), path.join(out, "fonts"));
  fs.writeFileSync(path.join(out, ".nojekyll"), "");

  // guide
  const { pages, assets, warnings } = loadGuide(guide);
  for (const w of warnings) log("avertissement : " + w);
  for (const a of assets) { fs.mkdirSync(path.dirname(path.join(out, "doc", a)), { recursive: true }); fs.copyFileSync(path.join(guide, a), path.join(out, "doc", a)); }
  const tpl = fs.readFileSync(path.join(site, "_tpl", "doc.html"), "utf8");
  const render = (outRel, title, nav, content, pager) => {
    const root = "../".repeat(outRel.split("/").length - 1) || "./";
    const html = tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => ({ root, title: esc(title), nav, content, pager, version }[k] ?? ""));
    fs.mkdirSync(path.dirname(path.join(out, outRel)), { recursive: true });
    fs.writeFileSync(path.join(out, outRel), html);
  };

  const hasIndex = pages.some((p) => p.out === "index.html");
  const all = pages.map((p) => ({ ...p, outFull: "doc/" + p.out }));
  const navPages = hasIndex ? all : [{ title: "Accueil du guide", out: "index.html", outFull: "doc/index.html", headings: [], virtual: true }, ...all];
  for (const p of all) {
    const idx = navPages.indexOf(p);
    const prev = navPages[idx - 1], next = navPages[idx + 1];
    const a = (q, cls, label) => (q ? `<a class="${cls}" href="${esc(rel(p.outFull, q.outFull))}" rel="${cls}"><small>${label}</small>${esc(q.title)}</a>` : "");
    const pager = prev || next ? `<nav class="pager" aria-label="Pages voisines">${a(prev, "prev", "Page précédente")}${a(next, "next", "Page suivante")}</nav>` : "";
    const content = p.hasH1 ? p.html : `<h1>${esc(p.title)}</h1>\n${p.html}`;
    render(p.outFull, p.title, navHtml(navPages, p, p.outFull), content, pager);
  }
  if (!hasIndex) {
    const home = navPages[0];
    const list = all.length
      ? `<ul>\n${all.map((p) => `<li><a href="${esc(rel(home.outFull, p.outFull))}">${esc(p.title)}</a></li>`).join("\n")}\n</ul>`
      : `<p>Le guide d’utilisation n’est pas encore publié sur ce site. En attendant, la documentation se trouve dans le dépôt : <a href="https://github.com/Sylvaiinn/rdvisio/tree/main/docs">dossier docs/</a> et <a href="https://github.com/Sylvaiinn/rdvisio#readme">README</a>.</p>`;
    render(home.outFull, "Guide d’utilisation", navHtml(navPages, home, home.outFull), `<h1>Guide d’utilisation</h1>\n${list}`, "");
  }

  // version dans les pages copiées
  for (const f of walk(out)) if (/\.html$/.test(f) && !f.startsWith("doc/")) { const p = path.join(out, f); const s = fs.readFileSync(p, "utf8"); if (s.includes("{{version}}")) fs.writeFileSync(p, s.replaceAll("{{version}}", version)); }
  return { out, version, pages: all.map((p) => p.outFull), assets, warnings };
}

/* ───────────────────────────────── CLI ─────────────────────────────────── */

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? path.resolve(process.argv[i + 1]) : d; };
  const r = build({ out: arg("--out", path.join(REPO, "site", "_out")), guide: arg("--guide", path.join(REPO, "docs", "guide")), log: (m) => console.warn(m) });
  console.log(`site généré dans ${path.relative(process.cwd(), r.out) || "."} (version ${r.version}, ${r.pages.length} page(s) de guide)`);
}
