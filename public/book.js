"use strict";
const root = $("#app");
const qs = new URLSearchParams(location.search);
if (qs.get("embed")) document.body.classList.add("embed");
let CFG = null, S = null; // S : état du parcours

const MONTHS_CACHE = new Map();
const OFFER = qs.get("offer") || ""; // lien personnel d'une offre de liste d'attente
const monthKey = (y, m) => `${y}-${pad(m)}`;
const firstOf = (key) => key + "-01";

function shell(...kids) {
  return h("div", { class: "shell" },
    h("header", { class: "topbar" }, brandBadge(CFG), h("div", {}, h("h1", {}, CFG.name), CFG.tagline && !S ? h("p", {}, CFG.tagline) : null)),
    ...kids,
    h("footer", { class: "foot muted small" }, CFG.footer, CFG.footer && CFG.legal_url ? " · " : null, CFG.legal_url ? h("a", { href: CFG.legal_url, rel: "noopener noreferrer", target: "_blank" }, "Mentions légales") : null,
      CFG.powered_by ? h("div", {}, poweredBy()) : null));
}
function nav(path) { history.pushState({}, "", path + (qs.get("embed") ? "?embed=1" : "")); S = null; route(); }

async function route() {
  const slug = location.pathname.replace(/^\/book\/?/, "").split("/")[0];
  if (!CFG) CFG = await api("GET", "/api/public/config");
  setTz(CFG.tz); document.title = CFG.name;
  if (CFG.needs_setup) return mount(root, h("main", { class: "card" }, h("h2", {}, "Bienvenue"), h("p", {}, "L'installation n'est pas terminée."), h("a", { class: "btn primary", href: "/admin" }, "Configurer l'application")));
  if (!CFG.enabled) return mount(root, shell(h("div", { class: "card empty" }, icon("ban"), h("strong", {}, "Réservations fermées"), h("span", {}, "Les réservations en ligne sont momentanément fermées."))));
  if (!slug) return home();
  const svc = CFG.services.find((x) => x.slug === slug);
  if (!svc) return mount(root, shell(h("div", { class: "card empty" }, icon("search" in ICONS ? "search" : "info"), h("strong", {}, "Ce service n'existe pas"), h("button", { on: { click: () => nav("/book") } }, "Voir les services"))));
  if (!S || S.svc.slug !== slug) {
    const start = qs.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(qs.get("date")) ? qs.get("date") : todayKey();
    S = { svc, ym: start.slice(0, 7), day: qs.get("date") || null, slot: null, step: 1, slots: [] };
  }
  await pick();
}

/* ---------- accueil : choix du service ---------- */
function home() {
  const v = CFG.vocab;
  if (!CFG.services.length) return mount(root, shell(h("div", { class: "card empty" }, h("p", {}, "Aucun service n'est ouvert à la réservation pour le moment. Revenez bientôt."))));
  if (CFG.services.length === 1 && !qs.get("list")) { history.replaceState({}, "", "/book/" + CFG.services[0].slug + (qs.get("embed") ? "?embed=1" : "")); return route(); }
  const cards = CFG.services.map((s) => {
    const b = h("button", { class: "svc", on: { click: () => nav("/book/" + s.slug) } },
      h("div", { class: "ic" }, icon(LOCICON[s.location] || "calendar", "lg")), h("strong", {}, s.name), s.description ? h("p", {}, s.description) : null,
      h("div", { class: "meta" }, h("span", {}, icon("clock"), s.duration_min + " min"), h("span", {}, money(s.price_cents, s.currency)), h("span", {}, icon(LOCICON[s.location] || "pin"), LOC[s.location])));
    b.style.setProperty("--c", s.color); return b;
  });
  mount(root, shell(h("section", { class: "hero" }, h("h2", {}, `Choisissez votre ${v.appointment}`), h("p", {}, CFG.tagline)), h("div", { class: "svc-grid" }, cards)));
}

/* ---------- service : calendrier, horaires, formulaire ---------- */
async function loadMonth() {
  const key = S.ym, ck = S.svc.slug + ":" + key;
  if (MONTHS_CACHE.has(ck)) { S.slots = MONTHS_CACHE.get(ck).slots; S.full = MONTHS_CACHE.get(ck).full; return; }
  const [y, m] = key.split("-").map(Number);
  const first = firstOf(key), from = first < todayKey() ? todayKey() : first;
  const nd = new Date(Date.UTC(y, m, 0)).getUTCDate(); // jours du mois
  const days = Math.max(1, nd - (Number(from.slice(8)) - 1));
  const r = await api("GET", `/api/public/services/${S.svc.slug}/slots?from=${from}&days=${Math.min(days, 62)}` + (OFFER ? `&offer=${encodeURIComponent(OFFER)}` : ""));
  MONTHS_CACHE.set(ck, { slots: r.slots, full: r.full || [] }); S.slots = r.slots; S.full = r.full || [];
}
async function pick() {
  S.step = S.slot ? 3 : 2;
  render();
  try { await loadMonth(); } catch (e) { return mount($("#main"), notice(e.message)); }
  const byDay = daysMap();
  if (!S.day || (!byDay.has(S.day) && !fullMap().has(S.day))) { if (!S.slot) S.day = [...byDay.keys()][0] || null; }
  render();
}
const fullMap = () => { const m = new Map(); for (const x of S.full || []) { const k = dayKey(x.start); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };
const daysMap = () => { const m = new Map(); for (const x of S.slots) { const k = dayKey(x.start); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };

function infoPanel() {
  const s = S.svc;
  return h("aside", { class: "info" },
    h("button", { class: "link back", on: { click: () => (S.step === 3 && !qs.get("embed-lock") ? (S.slot = null, pick()) : nav("/book" + (CFG.services.length > 1 ? "?list=1" : ""))) } }, icon("left"), S.step === 3 ? "Changer d'horaire" : "Tous les services"),
    h("h2", {}, s.name),
    h("div", { class: "meta" }, h("span", {}, icon("clock"), s.duration_min + " minutes"), h("span", {}, money(s.price_cents, s.currency)),
      h("span", {}, icon(LOCICON[s.location] || "pin"), LOC[s.location] + (s.location_detail ? " — " + s.location_detail : "")), s.visio ? h("span", {}, icon("video"), "Lien de visioconférence fourni") : null,
      s.capacity > 1 ? h("span", {}, icon("users"), `${s.capacity} places par session`) : null),
    s.description ? h("p", { class: "desc" }, s.description) : null,
    h("p", { class: "muted small" }, s.cancel_limit_hours ? `Annulation ou report possibles jusqu'à ${s.cancel_limit_hours} h avant le ${CFG.vocab.appointment}.` : `Annulation ou report possibles à tout moment.`, s.notice_hours >= 1 ? ` Réservation au moins ${s.notice_hours} h à l'avance.` : ""),
    h("div", { class: "steps", "aria-hidden": "true" }, [1, 2, 3].map((i) => h("i", { class: i <= S.step ? "on" : "" }))));
}
function render() {
  const s = S.svc;
  mount(root, shell(h("div", { class: "split" }, infoPanel(), h("section", { class: "main", id: "main" }, S.step === 3 ? form() : calendar()))));
  if (S.step === 3) { const n = $("#bk-name"); n && n.focus({ preventScroll: false }); }
  void s;
}

function calendar() {
  const [y, m] = S.ym.split("-").map(Number);
  const byDay = daysMap(), fullDays = CFG.waitlist ? fullMap() : new Map();
  const monthName = fmt(Date.UTC(y, m - 1, 15), { month: "long", year: "numeric" }, "UTC");
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // lundi = 0
  const nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = todayKey(), minYm = today.slice(0, 7);
  const maxMs = Date.now() + S.svc.max_days_ahead * 864e5, maxYm = dayKey(maxMs).slice(0, 7);
  const grid = h("div", { class: "cal", role: "grid", "aria-label": monthName }, ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"].map((d) => h("div", { class: "dow" }, d)));
  for (let i = 0; i < lead; i++) grid.append(h("div", { class: "day out" }));
  for (let d = 1; d <= nd; d++) {
    const key = `${S.ym}-${pad(d)}`, has = byDay.has(key), isFull = !has && fullDays.has(key), on = has || isFull;
    grid.append(h("button", { class: "day" + (has ? " has" : "") + (isFull ? " full" : "") + (S.day === key ? " sel" : "") + (key === today ? " today" : ""), disabled: !on, "aria-label": fmtDay(zoned(y, m, d, 12, 0)) + (has ? "" : isFull ? " : complet, liste d'attente possible" : " : indisponible"), "aria-pressed": on ? String(S.day === key) : null, on: { click: () => { S.day = key; render(); } } }, String(d)));
  }
  const list = S.day && byDay.get(S.day), fullList = S.day && fullDays.get(S.day);
  const times = h("div", { class: "times" }, list || fullList ? [h("h3", {}, fmtDay((list || fullList)[0].start)), (list || []).map((x) => h("button", { class: "time", on: { click: () => { S.slot = x; pick(); } } }, fmtTime(x.start), x.spots ? h("small", {}, `${x.spots} pl.`) : null)),
      (fullList || []).map((x) => h("button", { class: "time", disabled: true, "aria-label": fmtTime(x.start) + " : complet" }, fmtTime(x.start), h("small", {}, "complet")))]
    : [h("div", { class: "empty" }, icon("calendar"), h("span", {}, S.slots.length ? "Choisissez un jour en couleur." : "Aucun créneau ce mois-ci."))]);
  const wl = CFG.waitlist && (!S.slots.length || (S.day && fullDays.has(S.day))) ? waitlist() : null; // jour ou créneau complet, pas seulement mois vide
  return h("div", {}, h("h2", {}, "Choisissez une date"),
    h("div", { class: "pickgrid" }, h("div", {}, h("div", { class: "cal-head" }, h("h3", {}, monthName), h("div", { class: "cal-nav" },
      h("button", { "aria-label": "Mois précédent", disabled: S.ym <= minYm, on: { click: () => shiftMonth(-1) } }, icon("left")), h("button", { "aria-label": "Mois suivant", disabled: S.ym >= maxYm, on: { click: () => shiftMonth(1) } }, icon("right")))), grid), times),
    h("div", { class: "tzline" }, icon("clock"), `Heures affichées : ${CFG.tz.replace("_", " ")}`), wl);
}
async function shiftMonth(d) { const [y, m] = S.ym.split("-").map(Number); const n = new Date(Date.UTC(y, m - 1 + d, 1)); S.ym = monthKey(n.getUTCFullYear(), n.getUTCMonth() + 1); S.day = null; render(); try { await loadMonth(); } catch (e) { return toast(e.message, true); } const bd = daysMap(); S.day = [...bd.keys()][0] || null; render(); }

const dayLabel = (k) => { const [yy, mm, dd] = k.split("-").map(Number); return fmtDay(zoned(yy, mm, dd, 12, 0)); };
function waitlist() {
  const f = h("form", { class: "notice", on: { submit: async (e) => {
    e.preventDefault(); const d = new FormData(f);
    try { await api("POST", "/api/public/waitlist", { slug: S.svc.slug, date: S.day || todayKey(), seats: +d.get("seats") || 1, name: d.get("name"), email: d.get("email"), website: d.get("website"), ticket: CFG.ticket }); mount(f, icon("check"), "Vous serez prévenu par e-mail si une place se libère."); }
    catch (err) { toast(err.message, true); CFG = await api("GET", "/api/public/config"); }
  } } }, h("div", { style: "flex:1" }, h("strong", {}, S.day ? `Complet le ${dayLabel(S.day)} ? Prévenez-moi si une place se libère` : "Complet ? Prévenez-moi si une place se libère"), h("div", { class: "row mid", style: "margin-top:8px" }, S.svc.max_seats > 1 ? h("select", { name: "seats", "aria-label": "Nombre de places" }, Array.from({ length: S.svc.max_seats }, (_, i) => h("option", { value: i + 1 }, `${i + 1} place${i ? "s" : ""}`))) : null, h("input", { name: "name", placeholder: "Nom", required: true, "aria-label": "Nom" }), h("input", { name: "email", type: "email", placeholder: "E-mail", required: true, "aria-label": "E-mail" }),
    h("div", { class: "hp", "aria-hidden": "true" }, h("input", { name: "website", tabindex: "-1", autocomplete: "off" })), h("button", {}, "M'avertir"))));
  return f;
}

function seatPicker() {
  const s = S.svc, max = Math.min(s.max_seats || 1, S.slot.spots || s.max_seats || 1);
  if (max < 2) return null;
  const tot = h("span", { class: "muted small", id: "bk-total" }, s.price_cents > 0 ? money(s.price_cents, s.currency) : "");
  const sel = h("select", { id: "bk-seats", name: "seats", on: { change: () => { tot.textContent = s.price_cents > 0 ? `${sel.value} × ${money(s.price_cents, s.currency)} = ${money(s.price_cents * sel.value, s.currency)}` : ""; } } },
    Array.from({ length: max }, (_, i) => h("option", { value: i + 1 }, String(i + 1))));
  return h("div", { class: "seatpick" }, h("label", { for: "bk-seats" }, "Nombre de places"), sel, " ", tot);
}
function form() {
  const s = S.svc, v = CFG.vocab;
  const f = h("form", { id: "bk-form", on: { submit: submit } },
    h("h2", {}, "Vos coordonnées"),
    h("div", { class: "chosen" }, icon("calendar"), fmtFull(S.slot.start)),
    seatPicker(),
    h("div", { class: "form-grid" },
      h("div", {}, h("label", { for: "bk-name" }, "Nom et prénom"), h("input", { id: "bk-name", name: "name", required: true, minLength: 2, maxLength: 120, autocomplete: "name" })),
      h("div", {}, h("label", { for: "bk-email" }, "E-mail"), h("input", { id: "bk-email", name: "email", type: "email", required: true, autocomplete: "email" })),
      h("div", { class: "full" }, h("label", { for: "bk-phone" }, "Téléphone" + (s.require_phone ? "" : " (facultatif)")), h("input", { id: "bk-phone", name: "phone", type: "tel", required: s.require_phone, autocomplete: "tel" })),
      s.questions.map((q) => h("div", { class: "full" }, h("label", { for: "q-" + q.id }, q.label + (q.required ? "" : " (facultatif)")),
        q.type === "textarea" ? h("textarea", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, maxLength: 1000 })
          : q.type === "select" ? h("select", { id: "q-" + q.id, name: "q_" + q.id, required: q.required }, h("option", { value: "" }, "—"), (q.options || []).map((o) => h("option", {}, o)))
            : h("input", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, maxLength: 1000 }))),
      h("div", { class: "full" }, h("label", { for: "bk-notes" }, "Un message ? (facultatif)"), h("textarea", { id: "bk-notes", name: "notes", maxLength: 2000 }))),
    h("div", { class: "hp", "aria-hidden": "true" }, h("label", {}, "Ne pas remplir"), h("input", { name: "website", tabindex: "-1", autocomplete: "off" })),
    h("p", { class: "muted small", style: "margin-top:14px" }, `Vos informations servent uniquement à gérer ce ${v.appointment}.`),
    h("div", { id: "bk-err" }), h("button", { class: "primary big", type: "submit" }, icon("check"), `Confirmer le ${v.appointment}`));
  return f;
}
async function submit(e) {
  e.preventDefault();
  const f = e.target, d = new FormData(f), btn = f.querySelector("button[type=submit]");
  const answers = {}; for (const q of S.svc.questions) answers[q.id] = d.get("q_" + q.id) || "";
  btn.disabled = true;
  try {
    const r = await api("POST", "/api/public/bookings", { slug: S.svc.slug, start: S.slot.start, name: d.get("name"), email: d.get("email"), phone: d.get("phone"), notes: d.get("notes"), answers, seats: +d.get("seats") || 1, offer: OFFER || undefined, website: d.get("website"), ticket: CFG.ticket });
    MONTHS_CACHE.clear(); done(r);
  } catch (err) {
    mount($("#bk-err"), notice(err.message)); btn.disabled = false;
    CFG = await api("GET", "/api/public/config");
    if (err.status === 409) { MONTHS_CACHE.clear(); S.slot = null; setTimeout(() => pick(), 1600); }
  }
}
function done(r) {
  const b = r.booking, v = CFG.vocab;
  const row = (ic, t, sub) => h("div", { class: "r" }, icon(ic), h("div", {}, h("b", {}, t), sub ? h("span", {}, sub) : null));
  mount(root, shell(h("div", { class: "ticket" },
    h("div", { class: "top" }, h("div", { class: "okmark" }, icon("check")), h("h2", {}, v.appointment[0].toUpperCase() + v.appointment.slice(1) + " confirmé"), h("p", {}, r.message + (CFG.email ? " Un e-mail de confirmation vous a été envoyé." : ""))),
    h("div", { class: "perf" }),
    h("div", { class: "body" }, h("div", { class: "rows" },
      row("sparkles", b.service.name, `${b.service.duration_min} min · ${b.seats > 1 ? `${b.seats} places · ${money(b.total_cents, b.service.currency)}` : money(b.service.price_cents, b.service.currency)}`), row("calendar", fmtFull(b.start)), row(LOCICON[b.service.location] || "pin", LOC[b.service.location], b.service.location_detail),
      b.visio_url ? row("video", "Visioconférence", h("a", { href: b.visio_url, rel: "noopener noreferrer" }, "Rejoindre la salle")) : null, row("key", "Référence", h("span", { class: "ref" }, b.ref))),
      h("div", { class: "acts" }, h("a", { class: "btn primary", href: `/booking/${r.token}` }, icon("pencil"), "Modifier ou annuler"), h("a", { class: "btn", href: `/booking/${r.token}/ics` }, icon("download"), "Ajouter à mon agenda")),
      h("p", { class: "muted small", style: "margin:16px 0 0" }, "Conservez cette page : le lien permet de modifier ou d'annuler sans compte." + (CFG.email ? " Il figure aussi dans l'e-mail." : ""))))));
  window.scrollTo({ top: 0, behavior: "smooth" });
}
window.addEventListener("popstate", () => { S = null; route(); });
route().catch((e) => mount(root, h("main", { class: "card" }, notice(e.message))));
