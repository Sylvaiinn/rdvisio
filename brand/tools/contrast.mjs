// Calcule les couleurs dérivées (color-mix en sRGB, comme le navigateur) et les contrastes WCAG 2.x.
// Usage : node brand/tools/contrast.mjs [--write]   (--write régénère brand/palette.json)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const rgb2hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
export const mix = (a, pa, b) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => (v * pa + B[i] * (100 - pa)) / 100)); };
export const lum = (h) => { const c = hex2rgb(h).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// Accent du projet (valeur du réglage « couleur » de l'application) ; les neutres sont ceux de public/app.css.
const BRAND = "#2f6b4f";
export const light = {
  bg: "#ffffff", surface: "#ffffff", side: "#f9f9f8", fg: "#1f1f1d", muted: "#6b6b66", line: "#ebebe8", "line-strong": "#dcdcd8", hover: "#f3f3f1",
  ok: "#17693f", warn: "#8a5a00", bad: "#c0392b", brand: BRAND,
};
light["brand-ink"] = mix(BRAND, 82, "#000000");        // color-mix(in srgb, brand 82%, #000)
light.weak = mix(BRAND, 9, "#ffffff");                 // color-mix(in srgb, brand 9%, #fff)
export const dark = {
  bg: "#161615", surface: "#1c1c1b", side: "#191918", fg: "#ecebe8", muted: "#9b9992", line: "#2a2927", "line-strong": "#3a3935", hover: "#242423",
  ok: "#58c58a", warn: "#e0b04a", bad: "#f1867d", brand: BRAND,
};
dark["brand-ink"] = mix(BRAND, 55, "#ffffff");         // color-mix(in srgb, brand 55%, #fff)
dark.weak = mix(BRAND, 24, dark.surface);              // color-mix(in srgb, brand 24%, surface)
export const sage = { "sage-700": BRAND, "sage-300": "#8fc4a4", "sage-100": "#e4ece6" };
// Paires texte / fond contrôlées : [nom, premier plan, fond, seuil]
export const pairs = (t) => [
  ["Texte courant (fg sur bg)", t.fg, t.bg, 4.5],
  ["Texte secondaire (muted sur bg)", t.muted, t.bg, 4.5],
  ["Texte secondaire sur bandeau (muted sur side)", t.muted, t.side, 4.5],
  ["Lien (brand-ink sur bg)", t["brand-ink"], t.bg, 4.5],
  ["Lien sur fond teinté (brand-ink sur weak)", t["brand-ink"], t.weak, 4.5],
  ["Bouton principal (blanc sur brand)", "#ffffff", t.brand, 4.5],
  ["Succès (ok sur bg)", t.ok, t.bg, 4.5],
  ["Avertissement (warn sur bg)", t.warn, t.bg, 4.5],
  ["Erreur (bad sur bg)", t.bad, t.bg, 4.5],
  ["Bordure de contrôle du site (muted sur bg), WCAG 1.4.11", t.muted, t.bg, 3],
];
export const logoPairs = [
  ["Logo clair : R blanc sur sauge 700", "#ffffff", sage["sage-700"], 3],
  ["Logo sombre : R encre sur sauge 300", "#161615", sage["sage-300"], 3],
  ["Logotype encre sur blanc", "#1f1f1d", "#ffffff", 4.5],
  ["Logotype clair sur encre sombre", "#ecebe8", "#161615", 4.5],
  ["Pied de partage : sauge 300 sur encre sombre", sage["sage-300"], "#161615", 4.5],
];
// Constat sur l'application (hors périmètre de la charte) : la bordure de champ --line-strong n'atteint pas 3:1 (WCAG 1.4.11).
export const appFindings = [["Application : bordure de champ --line-strong sur bg (clair)", light["line-strong"], light.bg, 3], ["Application : bordure de champ --line-strong sur bg (sombre)", dark["line-strong"], dark.bg, 3]];
export function table() {
  const rows = [];
  for (const [mode, t] of [["clair", light], ["sombre", dark]]) for (const [n, a, b, min] of pairs(t)) rows.push({ mode, name: n, fg: a, bg: b, ratio: +ratio(a, b).toFixed(2), min });
  for (const [n, a, b, min] of logoPairs) rows.push({ mode: "logo", name: n, fg: a, bg: b, ratio: +ratio(a, b).toFixed(2), min });
  return rows;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = table();
  for (const r of rows) console.log(`${r.ratio >= r.min ? "OK  " : "ECHEC"} ${r.mode.padEnd(6)} ${String(r.ratio).padStart(5)} (min ${r.min})  ${r.name}  ${r.fg} / ${r.bg}`);
  for (const [n, a, b, min] of appFindings) console.log(`INFO  ${ratio(a, b).toFixed(2)} (WCAG ${min}) ${n}  ${a} / ${b}`);
  if (process.argv.includes("--write")) {
    const out = join(dirname(fileURLToPath(import.meta.url)), "..", "palette.json");
    writeFileSync(out, JSON.stringify({ light, dark, sage, contrasts: rows }, null, 2) + "\n");
    console.log("écrit", out);
  }
  if (rows.some((r) => r.ratio < r.min)) process.exitCode = 1;
}
