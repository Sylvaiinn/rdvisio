"use strict";
/* Utilitaires partagés : DOM, API, dates par fuseau. Aucune dépendance, aucun script en ligne (CSP). */
const h = (tag, props, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
};
const $ = (s, r = document) => r.querySelector(s);
const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };
const mount = (el, ...kids) => { clear(el).append(...kids.flat(Infinity).filter(Boolean)); return el; };

let csrf = null;
const setCsrf = (v) => { csrf = v; };
async function api(method, url, body) {
  const headers = { accept: "application/json", "x-lang": I18N.lang };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
  const r = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  let data = null; try { data = await r.json(); } catch {}
  if (!r.ok) throw Object.assign(new Error((data && data.error) || t("common.error", { status: r.status })), { status: r.status, data });
  return data;
}

let TZ = "Europe/Paris";
const setTz = (z) => { TZ = z; };
const fmt = (ms, o, tz = TZ) => new Intl.DateTimeFormat(I18N.intl, { timeZone: tz, ...o }).format(new Date(ms));
const fmtDay = (ms) => fmt(ms, { weekday: "long", day: "numeric", month: "long" });
const fmtShortDay = (ms) => fmt(ms, { weekday: "short", day: "numeric", month: "short" });
const fmtTime = (ms) => fmt(ms, { hour: "2-digit", minute: "2-digit" });
const fmtFull = (ms) => fmt(ms, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
/* Fuseau du visiteur, affiché en plus de celui de l'établissement s'il le demande (case à cocher mémorisée). */
const MYTZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } })();
const myTzWanted = () => { try { return localStorage.getItem("rdv.mytz") === "1"; } catch { return false; } };
const showMyTz = () => !!MYTZ && MYTZ !== TZ && myTzWanted();
const myTime = (ms) => fmt(ms, { hour: "2-digit", minute: "2-digit" }, MYTZ);
const myTimeFull = (ms) => t("book.my_time", { time: fmt(ms, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }, MYTZ), tz: tzLabel(MYTZ, ms) });
/** Fuseau lisible : nom de ville et décalage (Paris, UTC+1) au lieu de l'identifiant IANA brut. */
function tzLabel(tz, ms = Date.now()) {
  if (tz === "UTC" || tz === "Etc/UTC") return "UTC";
  const city = String(tz).split("/").pop().replace(/_/g, " ");
  try {
    const off = new Intl.DateTimeFormat(I18N.intl, { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName");
    return off && off.value !== city ? `${city}, ${off.value}` : city;
  } catch { return city; }
}
/** Jour AAAA-MM-JJ (fuseau de l'établissement) -> libellé long localisé. */
function fmtDayKey(k) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k || ""); return m ? fmtDay(zoned(+m[1], +m[2], +m[3], 12, 0)) : String(k || ""); }
const pad = (n) => String(n).padStart(2, "0");
function parts(ms, tz = TZ) {
  const o = {}; for (const p of new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms))) o[p.type] = +p.value;
  return o;
}
const offset = (ms, tz) => { const p = parts(ms, tz); return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000; };
function zoned(y, m, d, hh, mi, tz = TZ) { const g = Date.UTC(y, m - 1, d, hh, mi); let t = g - offset(g, tz) * 60000; t = g - offset(t, tz) * 60000; return t; }
const dayKey = (ms) => { const p = parts(ms); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
const todayKey = () => dayKey(Date.now());
const addDaysKey = (key, n) => { const [y, m, d] = key.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
/** valeur d'un <input type=datetime-local> exprimée dans le fuseau de l'établissement -> ms UTC */
function fromLocalInput(v) { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v || ""); return m ? zoned(+m[1], +m[2], +m[3], +m[4], +m[5]) : NaN; }
function toLocalInput(ms) { const p = parts(ms); return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`; }
const money = (cents, cur = "EUR") => cents ? new Intl.NumberFormat(I18N.intl, { style: "currency", currency: cur }).format(cents / 100) : t("common.free");
/* Libellés traduits à la demande (les objets restent indexables comme avant : LOC[x], STATUS[x], Object.entries(LOC)). */
const dict = (prefix, keys) => new Proxy(Object.fromEntries(keys.map((k) => [k, 1])), { get: (o, k) => (typeof k === "string" && k in o ? t(prefix + k) : undefined), ownKeys: (o) => Reflect.ownKeys(o), getOwnPropertyDescriptor: (o, k) => (k in o ? { enumerable: true, configurable: true, value: t(prefix + k) } : undefined) });
const LOC = dict("loc.", ["onsite", "phone", "visio", "customer"]);
const STATUS = dict("status.", ["confirmed", "pending_payment", "cancelled", "done", "noshow"]);

function toast(msg, bad) {
  const t = h("div", { class: "toast" + (bad ? " bad" : ""), role: bad ? "alert" : "status" }, msg);
  document.body.append(t); setTimeout(() => t.remove(), bad ? 9000 : 3800);
}
/* ---------- accessibilité des pages publiques ---------- */
let pubLive = null;
/** Annonce polie pour lecteur d'écran (région persistante, hors de la zone réaffichée). */
function pubAnnounce(msg) {
  if (!pubLive) { pubLive = h("div", { class: "sr-only", role: "status", "aria-live": "polite", "aria-atomic": "true" }); document.body.append(pubLive); }
  pubLive.textContent = "";
  setTimeout(() => { pubLive.textContent = msg; }, 60);
}
const pubTitle = (...parts) => { document.title = parts.filter(Boolean).join(" — "); };
const pubMain = (...kids) => h("main", { id: "main", tabindex: "-1" }, ...kids);
const pubSkip = () => h("a", { class: "skip", href: "#main", on: { click: (e) => { e.preventDefault(); const m = $("#main"); if (m) m.focus(); } } }, t("a11y.skip"));
const pubReduced = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
const pubScrollTop = () => window.scrollTo({ top: 0, behavior: pubReduced() ? "auto" : "smooth" });
/** Pluriel simple : clé_one pour 1, clé_other sinon. */
const pubPlural = (base, n, vars) => t(base + (n === 1 ? "_one" : "_other"), { n, ...vars });
function notice(msg, kind = "err") { return h("div", { class: "notice " + kind, role: kind === "err" ? "alert" : "status" }, msg); }
/* Garde de contraste de la couleur de marque (WCAG) : texte noir ou blanc sur la marque (--on-brand), encre des liens
   (--brand-ink) assombrie ou éclaircie jusqu'à 4,5:1, anneau de focus (--focus) si la marque est trop claire. Logique pure, testée. */
const BG_LIGHT = [255, 255, 255], BG_DARK = [28, 28, 27], INK_DARK = [17, 17, 17];
const lumOf = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratioOf = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mixRgb = (a, b, pa) => a.map((v, i) => Math.round(v * pa / 100 + b[i] * (100 - pa) / 100));
const hexOf = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
function parseHex(s) { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(s || "").trim()); if (!m) return null; let x = m[1]; if (x.length === 3) x = [...x].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); }
function brandGuard(hex, dark) {
  const brand = parseHex(hex); if (!brand) return null;
  const surface = dark ? BG_DARK : BG_LIGHT, weak = mixRgb(brand, surface, dark ? 24 : 9);
  let onBrand = ratioOf(brand, BG_LIGHT) >= ratioOf(brand, INK_DARK) ? BG_LIGHT : INK_DARK;
  if (ratioOf(brand, onBrand) < 4.5) onBrand = ratioOf(brand, BG_LIGHT) >= ratioOf(brand, [0, 0, 0]) ? BG_LIGHT : [0, 0, 0]; // teintes moyennes : noir pur
  const toward = dark ? BG_LIGHT : [0, 0, 0], start = dark ? 55 : 82;
  let p = start, ink = mixRgb(brand, toward, p);
  while (p > 0 && !(ratioOf(ink, surface) >= 4.5 && ratioOf(ink, weak) >= 4.5)) { p -= 2; ink = mixRgb(brand, toward, p); }
  return { onBrand: hexOf(onBrand), ink: hexOf(ink), inkChanged: p !== start, hover: onBrand !== BG_LIGHT ? hexOf(mixRgb(brand, [0, 0, 0], 85)) : null, focus: ratioOf(brand, surface) < 3 ? hexOf(ink) : null };
}
function applyBrandGuard() {
  const el = document.documentElement, st = el.style;
  for (const k of ["--on-brand", "--brand-ink", "--brand-hover", "--focus"]) st.removeProperty(k);
  const g = brandGuard(getComputedStyle(el).getPropertyValue("--brand"), !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches));
  if (!g) return;
  st.setProperty("--on-brand", g.onBrand);
  if (g.inkChanged) st.setProperty("--brand-ink", g.ink);
  if (g.hover) st.setProperty("--brand-hover", g.hover);
  if (g.focus) st.setProperty("--focus", g.focus);
}
if (typeof document !== "undefined") { applyBrandGuard(); if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyBrandGuard); }
function applyTheme(cfg) {
  if (cfg && cfg.name) document.title = cfg.title ? `${cfg.title} — ${cfg.name}` : cfg.name;
}

/* ---------- icônes (traits, style Lucide) ---------- */
const ICONS = {
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-5M12 8h.01"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0116 0z"/><circle cx="12" cy="10" r="3"/>',
  video: '<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="3"/>',
  phone: '<path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1.9.4 1.8.7 2.7a2 2 0 01-.5 2.1L8.1 9.9a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.7.7a2 2 0 011.7 2z"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><path d="M9 22V12h6v10"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  left: '<path d="M15 18l-6-6 6-6"/>', right: '<path d="M9 18l6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  users: '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8"/>',
  user: '<path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  layers: '<path d="M12 2l10 5-10 5L2 7z"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 01-12 0V8z"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M22 7l-10 6L2 7"/>',
  logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>',
  external: '<path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3"/>',
  euro: '<path d="M18 7a7 7 0 100 10M4 10h10M4 14h10"/>',
  download: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  key: '<circle cx="8" cy="15" r="5"/><path d="M12 11l9-9M17 6l3 3M15 8l2 2"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0zM12 9v4M12 17h.01"/>',
  trend: '<path d="M23 6l-9.5 9.5-5-5L1 18"/><path d="M17 6h6v6"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="M4.9 4.9l14.2 14.2"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  repeat: '<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 014-4h14M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 01-4 4H3"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.5-6.9A2 2 0 0016.8 4H7.2a2 2 0 00-1.7 1.1z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
  pencil: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
};
function icon(name, cls = "") {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "ico " + cls); s.setAttribute("aria-hidden", "true"); s.innerHTML = ICONS[name] || "";
  return s;
}
const LOCICON = { onsite: "pin", phone: "phone", visio: "video", customer: "home" };
const withIcon = (name, ...kids) => h("span", {}, icon(name), " ", ...kids);
const initial = (s) => (String(s || "?").trim()[0] || "?").toUpperCase();
function brandBadge(cfg) { return cfg.logo_url ? h("img", { class: "logo", src: cfg.logo_url, alt: "" }) : null; }
function poweredBy() { return h("span", { class: "pw" }, t("common.powered_by") + " ", h("a", { href: "https://github.com/Sylvaiinn/rdvisio", target: "_blank", rel: "noopener noreferrer" }, "Rdvisio")); }

/* Bloc « Payer » (lien externe saisi par l'administrateur) : bouton, instruction, montant et délai restant. Rien n'est traité ici. */
const leftLabel = (ms) => { const m = Math.max(0, Math.ceil(ms / 60000)), hh = Math.floor(m / 60); return hh ? t("pay.hm", { h: hh, m: m % 60 }) : t("pay.min", { m }); };
function payBlock(b) {
  const p = b && b.status === "pending_payment" ? b.payment : null;
  if (!p || !/^https:\/\//.test(p.url)) return null;
  const left = h("p", { class: "small", style: "margin:6px 0 0", "aria-live": "off" });
  const alertBox = h("div", { class: "sr-only", role: "status" }); let stage = 0; // annonce à 5 min, 1 min et à l'échéance seulement
  const tick = () => {
    if (!p.expires_at) return; const d = p.expires_at - Date.now();
    left.textContent = d > 0 ? t("pay.deadline", { left: leftLabel(d) }) : t("pay.deadline_passed");
    const now = d <= 0 ? 3 : d <= 60000 ? 2 : d <= 300000 ? 1 : 0;
    if (now > stage) { stage = now; alertBox.textContent = left.textContent; }
  };
  tick(); if (p.expires_at) { const id = setInterval(() => { if (!left.isConnected) return clearInterval(id); tick(); }, 30000); }
  return h("div", { class: "notice pay", style: "display:block;margin:16px 0" }, h("strong", {}, t("pay.title")),
    h("p", { style: "margin:6px 0" }, t("pay.pending_info")),
    p.amount_cents > 0 ? h("p", { style: "margin:6px 0" }, t("pay.amount", { amount: money(p.amount_cents, p.currency) + " (" + t(p.is_deposit ? "pay.kind_deposit" : "pay.kind_full") + ")" })) : null,
    h("p", { style: "margin:6px 0;white-space:pre-line" }, p.note || t("pay.default_note")),
    h("p", { style: "margin:10px 0" }, h("a", { class: "btn primary", href: p.url, target: "_blank", rel: "noopener noreferrer" }, t("pay.button"))), p.expires_at ? left : null, alertBox, h("p", { class: "muted small", style: "margin:8px 0 0" }, t("pay.no_calendar")));
}
