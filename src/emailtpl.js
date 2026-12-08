"use strict";
// Modèles de courriel : variables {{nom}} à liste blanche, rendu texte + HTML (tables, styles en ligne).
// Aucune évaluation : le modèle est découpé en morceaux de texte et en jetons ; seuls les jetons connus sont
// remplacés par des valeurs, échappées pour le HTML. Le corps du modèle est du texte : jamais de HTML libre.
const U = require("./util");

const TYPES = ["confirmation", "reminder", "cancellation", "moved", "closure", "payment_pending"];
const LAYOUTS = ["sobre", "moderne", "minimal"];
const TOKENS = ["client_name", "service", "date", "time", "date_time", "duration", "location", "ref", "brand", "appointment", "appointment_cap",
  "manage_url", "cancel_url", "move_url", "calendar_url", "visio_url", "reason", "reason_line", "closure_info", "details", "confirm_text",
  "footer", "client_time", "client_tz", "timezone", "payment_url", "payment_amount", "payment_note", "payment_deadline", "provider_name"];
const TOKEN_SET = new Set(TOKENS);
const SUBJECT_FORBIDDEN = new Set(["details", "manage_url", "cancel_url", "move_url", "calendar_url", "visio_url", "payment_url"]);
const LIMITS = { subject: 200, body: 5000, sms: 320 };
const TOKEN_RE = /\{\{\s*([^{}\s]*)\s*\}\}/g;

/** Découpe un modèle en [{text}|{token}]. Tout `{{` ou `}}` qui ne forme pas un jeton complet est une erreur. */
function parse(tpl) {
  const out = []; let last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(tpl))) {
    if (m.index > last) out.push({ text: tpl.slice(last, m.index) });
    out.push({ token: m[1] });
    last = m.index + m[0].length;
  }
  if (last < tpl.length) out.push({ text: tpl.slice(last) });
  return out;
}
/** Vérifie un champ ; lève HttpError(400, clé, …) : l'enregistrement d'un jeton inconnu est refusé. */
function validateField(value, kind) {
  if (typeof value !== "string") throw new U.HttpError(400, "err.tpl_invalid");
  if (value.length > LIMITS[kind]) throw new U.HttpError(400, "err.tpl_too_long", undefined, { max: LIMITS[kind] });
  for (const seg of parse(value)) {
    if (seg.token !== undefined) {
      if (!TOKEN_SET.has(seg.token)) throw new U.HttpError(400, "err.tpl_unknown_token", undefined, { token: "{{" + seg.token + "}}" });
      if (kind === "subject" && SUBJECT_FORBIDDEN.has(seg.token)) throw new U.HttpError(400, "err.tpl_token_in_subject", undefined, { token: "{{" + seg.token + "}}" });
    } else if (/\{\{|\}\}/.test(seg.text)) throw new U.HttpError(400, "err.tpl_malformed");
  }
  return value;
}
/** Nettoie la saisie (fins de ligne, caractères de contrôle) puis valide. */
function normalizeField(value, kind) {
  const v = typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "") : value;
  const s = typeof v === "string" ? (kind === "subject" ? v.replace(/\n+/g, " ").trim() : v.trim()) : v;
  return validateField(s, kind);
}

/** Texte brut d'un paragraphe : valeurs telles quelles. */
function renderPlain(tpl, vals) {
  return parse(tpl).map((s) => (s.token !== undefined ? String(vals[s.token] ?? "") : s.text)).join("");
}
/** Fragment HTML d'un paragraphe : texte du modèle ET valeurs échappés ; \n -> <br>. */
function renderHtmlInline(tpl, vals) {
  return parse(tpl).map((s) => U.esc(s.token !== undefined ? String(vals[s.token] ?? "") : s.text)).join("").replace(/\n/g, "<br>");
}
const paragraphs = (body) => String(body).replace(/\r\n?/g, "\n").split(/\n{2,}/);
/** Sujet : une seule ligne, sans CR/LF (anti-injection d'en-tête). */
const renderSubject = (tpl, vals) => renderPlain(tpl, vals).replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();

/* ---------- mise en page HTML ---------- */
const hex = (c) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : "#5b4cf5");
const lumOf = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const rgbOf = (c) => { const n = parseInt(hex(c).slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
function contrast(c) { return lumOf(rgbOf(c)) > 0.4 ? "#111827" : "#ffffff"; }
/** Couleur de marque assombrie jusqu'à 4,5:1 au moins sur fond blanc : pour le TEXTE (liens, boutons secondaires) ; la couleur d'origine reste pour les aplats. */
function ink(c) {
  let rgb = rgbOf(c);
  for (let i = 0; i < 40 && 1.05 / (lumOf(rgb) + 0.05) < 4.5; i++) rgb = rgb.map((v) => Math.floor(v * 0.92));
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
}
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";
const safeUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(u || "") ? u : "");

function button(label, url, accent, style) {
  const fg = contrast(accent), href = U.esc(url), txt = U.esc(label), tc = ink(accent);
  if (style === "link") return `<a class="lk" href="${href}" style="color:${tc};font:600 14px ${FONT};text-decoration:underline;margin-right:18px;">${txt}</a>`;
  const filled = style === "primary";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-block;margin:0 8px 8px 0;"><tr><td bgcolor="${filled ? accent : "#ffffff"}" class="${filled ? "btn" : "btn2"}" style="border-radius:6px;border:1px solid ${filled ? accent : tc};"><a href="${href}" style="display:inline-block;padding:11px 20px;font:600 14px ${FONT};color:${filled ? fg : tc};text-decoration:none;border-radius:6px;">${txt}</a></td></tr></table>`;
}

/**
 * opts : { layout, lang, brand, color, logoUrl, subject, blocks:[{html}|{details:[[label,value]]}], actions:[{label,url,primary}], footer }
 * Retourne un document HTML complet (600 px, tables, styles en ligne ; <style> seulement pour le mode sombre et le mobile).
 */
function renderHtml(o) {
  const layout = LAYOUTS.includes(o.layout) ? o.layout : "sobre";
  const accent = hex(o.color), fg = contrast(accent), brand = U.esc(o.brand || "");
  const logo = safeUrl(o.logoUrl) ? `<img src="${U.esc(safeUrl(o.logoUrl))}" alt="" height="40" style="display:inline-block;max-height:40px;width:auto;border:0;vertical-align:middle;margin-right:10px;">` : "";
  const text = "color:#1f2937;";
  const blocks = o.blocks.map((b) => {
    if (b.details) {
      const rows = b.details.map(([l, v], i) => `<tr><td class="mu ln" style="padding:8px 12px 8px 0;font:13px ${FONT};color:#5b6472;border-top:${i ? "1px solid #e5e7eb" : "0"};white-space:nowrap;vertical-align:top;">${U.esc(l)}</td><td class="tx ln" style="padding:8px 0;font:600 15px ${FONT};${text}border-top:${i ? "1px solid #e5e7eb" : "0"};">${U.esc(v)}</td></tr>`).join("");
      const box = layout === "minimal" ? "" : `background:#f9fafb;border-radius:8px;padding:6px 16px;`;
      return `<table role="presentation" class="det" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px;"><tr><td style="${box}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr></table>`;
    }
    return `<p class="tx" style="margin:0 0 16px;font:16px/1.55 ${FONT};${text}">${b.html}</p>`;
  }).join("");
  const acts = o.actions.length ? `<div style="margin:8px 0 6px;">${o.actions.map((a, i) => button(a.label, a.url, accent, layout === "minimal" ? "link" : a.primary || (layout === "moderne" && i === 0) ? "primary" : "secondary")).join("")}</div>` : "";
  const foot = `<p class="mu" style="margin:0;font:12px/1.5 ${FONT};color:#5b6472;">${brand}${o.footer ? "<br>" + U.esc(o.footer).replace(/\n/g, "<br>") : ""}</p>`;
  let head, wrapStyle, bodyPad = "28px 32px";
  if (layout === "moderne") {
    head = `<tr><td bgcolor="${accent}" style="background:${accent};padding:22px 32px;border-radius:12px 12px 0 0;">${logo}<h1 style="display:inline;margin:0;font:700 20px ${FONT};color:${fg};vertical-align:middle;">${brand}</h1></td></tr>`;
    wrapStyle = "border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.12);";
  } else if (layout === "minimal") {
    head = `<tr><td style="padding:28px 32px 0;">${logo}<h1 style="display:inline;margin:0;font:600 14px ${FONT};letter-spacing:.04em;text-transform:uppercase;color:${ink(accent)};vertical-align:middle;">${brand}</h1></td></tr>`;
    wrapStyle = "border:0;"; bodyPad = "18px 32px 28px";
  } else {
    head = `<tr><td class="ln" style="padding:24px 32px 18px;border-top:4px solid ${accent};border-bottom:1px solid #e5e7eb;">${logo}<h1 class="tx" style="display:inline;margin:0;font:700 22px ${SERIF};color:#111827;vertical-align:middle;">${brand}</h1></td></tr>`;
    wrapStyle = "border:1px solid #e5e7eb;border-radius:4px;";
  }
  const outerBg = layout === "minimal" ? "#ffffff" : "#f3f4f6";
  return `<!doctype html>
<html lang="${U.esc(o.lang || "fr")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${U.esc(o.subject)}</title>
<style>@media (prefers-color-scheme: dark){.bg{background:#0f172a!important}.card{background:#1e293b!important;border-color:#334155!important}.tx{color:#e5e7eb!important}.mu{color:#9ca3af!important}.ln{border-color:#334155!important}.det td{background:#0f172a!important}.btn2{background:#1e293b!important}.btn2 a,.lk{color:#e0e7ff!important}}@media (max-width:620px){.w{width:100%!important}.pad{padding:20px!important}}</style></head>
<body class="bg" style="margin:0;padding:0;background:${outerBg};"><table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${outerBg}" style="background:${outerBg};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="w card" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:600px;max-width:600px;background:#ffffff;${wrapStyle}">${head}
<tr><td class="pad" style="padding:${bodyPad};">${blocks}${acts}</td></tr>
<tr><td class="pad ln" style="padding:16px 32px 24px;border-top:1px solid #e5e7eb;">${foot}</td></tr></table></td></tr></table></body></html>`;
}

/**
 * Rend un message complet.
 * @param {{subject:string, body:string}} tpl  modèle (sujet + corps texte)
 * @param {object} vals  valeurs des jetons (chaînes) ; `details` doit être une liste de [libellé, valeur] dans `detailRows`
 * @param {{layout, lang, brand, color, logoUrl, footer, detailRows:[[l,v]], actions:[{label,url,primary}], signature}} o
 */
function render(tpl, vals, o) {
  const values = Object.assign(Object.create(null), vals);
  const rows = o.detailRows || [];
  const kv = o.kv || ((k, v) => `${k} : ${v}`);
  const plainDetails = rows.map(([l, v]) => kv(l, v)).join("\n");
  const subject = renderSubject(tpl.subject, values);
  const actions = (o.actions || []).filter((a) => safeUrl(a.url));
  const textParts = [], blocks = [];
  for (const p of paragraphs(tpl.body)) {
    const sole = p.trim().replace(/\s/g, "") === "{{details}}";
    const plain = renderPlain(p, { ...values, details: plainDetails }).trim();
    if (!plain) continue;
    textParts.push(plain);
    if (sole) blocks.push({ details: rows });
    else blocks.push({ html: renderHtmlInline(p.trim(), { ...values, details: plainDetails }) });
  }
  const sig = [o.brand, o.footer].filter(Boolean).join("\n");
  const text = [...textParts, ...(actions.length ? [actions.map((a) => kv(a.label, a.url)).join("\n")] : []), sig].join("\n\n") + "\n";
  const html = renderHtml({ layout: o.layout, lang: o.lang, brand: o.brand, color: o.color, logoUrl: o.logoUrl, subject, blocks, actions, footer: o.footer });
  return { subject, text, html };
}

module.exports = { TYPES, LAYOUTS, TOKENS, parse, validateField, normalizeField, render, renderSubject, renderPlain, renderHtml, contrast, ink, safeUrl, LIMITS };
