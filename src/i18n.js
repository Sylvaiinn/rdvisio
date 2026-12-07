"use strict";
// Couche i18n unique côté serveur. Les dictionnaires vivent dans src/locales/<code>.json (clés stables, plates).
// Ajouter une langue = déposer un fichier <code>.json ; rien d'autre à modifier. Repli : langue demandée → fr → clé brute.
const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "locales");
const FALLBACK = "fr";
let dicts = null;

function load() {
  dicts = {};
  for (const f of fs.readdirSync(DIR)) {
    const m = /^([a-z]{2,3})\.json$/.exec(f);
    if (m) dicts[m[1]] = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
  }
  if (!dicts[FALLBACK]) throw new Error("locales/fr.json manquant");
}
const all = () => { if (!dicts) load(); return dicts; };

const supported = (code) => typeof code === "string" && Object.prototype.hasOwnProperty.call(all(), code);
/** « en-US », « EN_gb », « fr » -> code pris en charge, ou null */
function normalize(code) {
  if (typeof code !== "string") return null;
  const p = code.trim().toLowerCase().split(/[-_]/)[0];
  return supported(p) ? p : null;
}
function langs() {
  return Object.keys(all()).sort((a, b) => (a === FALLBACK ? -1 : b === FALLBACK ? 1 : a.localeCompare(b))).map((code) => ({ code, name: all()[code]._name || code }));
}
/** En-tête Accept-Language -> premier code pris en charge (selon q), sinon `def` (puis fr). */
function negotiate(header, def) {
  const items = String(header || "").split(",").map((s, i) => {
    const [tag, ...ps] = s.trim().split(";");
    const q = ps.map((x) => /^\s*q\s*=\s*([\d.]+)\s*$/.exec(x)).find(Boolean);
    return { tag, q: q ? parseFloat(q[1]) : 1, i };
  }).filter((x) => x.tag && x.tag !== "*" && x.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
  for (const it of items) { const n = normalize(it.tag); if (n) return n; }
  return normalize(def) || FALLBACK;
}
function interp(s, vars) {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}
/** Traduit une clé ; `vars` remplace {nom}. Clé absente partout : renvoyée telle quelle. */
function t(lang, key, vars) {
  const d = all();
  const s = (d[lang] && d[lang][key]) ?? d[FALLBACK][key];
  return s === undefined ? key : interp(s, vars);
}
/** Dictionnaire complet d'une langue (repli fr déjà appliqué), sans les clés internes. */
function bundle(lang) {
  const d = all(), code = supported(lang) ? lang : FALLBACK;
  return { ...d[FALLBACK], ...d[code] };
}
const intl = (lang) => (all()[lang] && all()[lang]._intl) || lang || "fr-FR";
/** Formate un instant avec Intl selon la langue et le fuseau. */
const fmt = (lang, ms, tz, opts) => new Intl.DateTimeFormat(intl(lang), { timeZone: tz, ...opts }).format(new Date(ms));
/** Un message d'erreur est une clé de traduction s'il a la forme `err.xxx`. */
const isKey = (s) => typeof s === "string" && /^err\.[a-z0-9_]+$/.test(s);
/** Valeur stockée = texte d'usine d'une langue ? alors la version de `lang`, sinon la valeur personnalisée. */
function localizedDefault(k, value, lang) {
  for (const d of Object.values(all())) if (d[k] === value) return t(lang, k);
  return value;
}
const capitalize = (s) => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);

module.exports = { load, supported, normalize, langs, negotiate, t, bundle, intl, fmt, isKey, localizedDefault, capitalize, FALLBACK, DIR, interp };
