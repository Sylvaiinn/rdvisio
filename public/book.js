"use strict";
const root = $("#app");
const qs = new URLSearchParams(location.search);
if (qs.get("embed")) document.body.classList.add("embed");
let CFG = null, S = null; // S : état du parcours
let focusNext = false; // vrai après une navigation voulue : le focus va au titre de l'étape
const all = (sel, r = document) => [...r.querySelectorAll(sel)];

const MONTHS_CACHE = new Map();
const OFFER = qs.get("offer") || ""; // lien personnel d'une offre de liste d'attente
const monthKey = (y, m) => `${y}-${pad(m)}`;
const firstOf = (key) => key + "-01";

/** Recharge la configuration (textes et vocabulaire dans la langue choisie) puis réaffiche. */
async function reload() { CFG = null; MONTHS_CACHE.clear(); await route(); }
function shell(...kids) {
  return h("div", { class: "shell" }, pubSkip(),
    h("header", { class: "topbar" }, brandBadge(CFG), h("div", {}, h("h1", {}, CFG.name), CFG.tagline && !S ? h("p", {}, CFG.tagline) : null), h("div", { class: "grow" }), I18N.picker(reload)),
    pubMain(...kids),
    h("footer", { class: "foot muted small" }, CFG.footer, CFG.footer && CFG.legal_url ? " · " : null, CFG.legal_url ? h("a", { href: CFG.legal_url, rel: "noopener noreferrer", target: "_blank" }, t("book.legal")) : null,
      CFG.powered_by ? h("div", {}, poweredBy()) : null));
}
function nav(path) { focusNext = true; history.pushState({}, "", path + (qs.get("embed") ? "?embed=1" : "")); S = null; route(); }

async function route() {
  const slug = location.pathname.replace(/^\/book\/?/, "").split("/")[0];
  if (!CFG) { await I18N.init(); CFG = await api("GET", "/api/public/config"); I18N.setVocab(CFG.vocab); }
  setTz(CFG.tz); document.title = CFG.name;
  if (CFG.needs_setup) return mount(root, h("main", { class: "card" }, h("h2", {}, t("book.welcome")), h("p", {}, t("book.setup_incomplete")), h("a", { class: "btn primary", href: "/admin" }, t("book.configure"))));
  if (!CFG.enabled) return mount(root, shell(h("div", { class: "card empty" }, icon("ban"), h("strong", {}, t("book.closed_title")), h("span", {}, t("book.closed_text")))));
  if (!slug) return home();
  const svc = CFG.services.find((x) => x.slug === slug);
  if (!svc) return mount(root, shell(h("div", { class: "card empty" }, icon("info"), h("strong", {}, t("book.no_such_service")), h("button", { on: { click: () => nav("/book") } }, t("book.see_services")))));
  if (!S || S.svc.slug !== slug) {
    const start = qs.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(qs.get("date")) ? qs.get("date") : todayKey();
    const wanted = Number(qs.get("resource")); // lien d'une offre de liste d'attente : prestataire déjà choisi
    S = { svc, ym: start.slice(0, 7), day: qs.get("date") || null, slot: null, step: 1, slots: [], resource: providersOf(svc).some((p) => p.id === wanted) ? wanted : null };
  } else S.svc = svc;
  await pick();
}

/* ---------- accueil : choix du service ---------- */
function home() {
  if (!CFG.services.length) return mount(root, shell(h("div", { class: "card empty" }, h("p", {}, t("book.no_services")))));
  if (CFG.services.length === 1 && !qs.get("list")) { history.replaceState({}, "", "/book/" + CFG.services[0].slug + (qs.get("embed") ? "?embed=1" : "")); return route(); }
  const cards = CFG.services.map((s) => {
    const b = h("button", { class: "svc", on: { click: () => nav("/book/" + s.slug) } },
      h("div", { class: "ic" }, icon(LOCICON[s.location] || "calendar", "lg")), h("strong", {}, s.name), s.description ? h("p", {}, s.description) : null,
      h("div", { class: "meta" }, h("span", {}, icon("clock"), t("book.min", { n: s.duration_min })), h("span", {}, money(s.price_cents, s.currency)), h("span", {}, icon(LOCICON[s.location] || "pin"), LOC[s.location])));
    b.style.setProperty("--c", s.color); return b;
  });
  mount(root, shell(h("section", { class: "hero" }, h("h2", { id: "svc-title", tabindex: "-1" }, t("book.choose_appointment"))), h("div", { class: "svc-grid" }, cards)));
  pubTitle(t("pt.home"), CFG.name); focusStep();
}
/** Déplace le focus sur le titre de l'étape quand l'utilisateur vient de changer d'étape (jamais au premier chargement). */
function focusStep() { if (!focusNext) return; focusNext = false; const el = $("#svc-title"); if (el) el.focus(); }

/* ---------- service : calendrier, horaires, formulaire ---------- */
const providersOf = (svc) => (svc.client_choice && svc.providers) || [];
const providerOf = () => providersOf(S.svc).find((p) => p.id === S.resource) || null;
async function loadMonth() {
  const key = S.ym, ck = S.svc.slug + ":" + key + ":" + (S.resource || 0);
  if (MONTHS_CACHE.has(ck)) { S.slots = MONTHS_CACHE.get(ck).slots; S.full = MONTHS_CACHE.get(ck).full; return; }
  const [y, m] = key.split("-").map(Number);
  const first = firstOf(key), from = first < todayKey() ? todayKey() : first;
  const nd = new Date(Date.UTC(y, m, 0)).getUTCDate(); // jours du mois
  const days = Math.max(1, nd - (Number(from.slice(8)) - 1));
  const r = await api("GET", `/api/public/services/${S.svc.slug}/slots?from=${from}&days=${Math.min(days, 62)}` + (OFFER ? `&offer=${encodeURIComponent(OFFER)}` : "") + (S.resource ? `&resource=${S.resource}` : ""));
  MONTHS_CACHE.set(ck, { slots: r.slots, full: r.full || [] }); S.slots = r.slots; S.full = r.full || [];
}
async function pick() {
  S.step = S.slot ? 3 : 2;
  if (S.step === 3) return render(); // le formulaire n'a pas besoin du mois : un seul affichage, la saisie n'est jamais écrasée
  S.busy = true; render();
  try { await loadMonth(); } catch (e) { S.busy = false; return mount($("#step"), notice(e.message)); }
  const byDay = daysMap();
  if (!S.day || (!byDay.has(S.day) && !fullMap().has(S.day))) S.day = [...byDay.keys()][0] || null;
  S.busy = false; render();
}
const fullMap = () => { const m = new Map(); for (const x of S.full || []) { const k = dayKey(x.start); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };
const daysMap = () => { const m = new Map(); for (const x of S.slots) { const k = dayKey(x.start); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };

function infoPanel() {
  const s = S.svc;
  return h("aside", { class: "info" },
    h("button", { class: "link back", on: { click: () => (S.step === 3 && !qs.get("embed-lock") ? (S.slot = null, focusNext = true, pick()) : nav("/book" + (CFG.services.length > 1 ? "?list=1" : ""))) } }, icon("left"), S.step === 3 ? t("book.change_time") : t("book.all_services")),
    h("h2", { id: "svc-title", tabindex: "-1" }, s.name),
    h("div", { class: "meta" }, h("span", {}, icon("clock"), t("book.minutes", { n: s.duration_min })), h("span", {}, money(s.price_cents, s.currency)),
      h("span", {}, icon(LOCICON[s.location] || "pin"), LOC[s.location] + (s.location_detail ? " — " + s.location_detail : "")), s.visio ? h("span", {}, icon("video"), t("book.visio_link")) : null,
      s.capacity > 1 ? h("span", {}, icon("users"), t("book.capacity", { n: s.capacity })) : null),
    s.description ? h("p", { class: "desc" }, s.description) : null,
    h("p", { class: "muted small" }, s.cancel_limit_hours ? t("book.cancel_until", { n: s.cancel_limit_hours }) : t("book.cancel_anytime"), s.notice_hours >= 1 ? " " + t("book.notice", { n: s.notice_hours }) : ""),
    h("div", { class: "steps", "aria-hidden": "true" }, [1, 2, 3].map((i) => h("i", { class: i <= S.step ? "on" : "" }))));
}
/** Élément focalisé à conserver d'un affichage à l'autre (repéré par data-fk). */
const activeFk = () => { const a = document.activeElement; return a && a.dataset && a.dataset.fk ? a.dataset.fk : ""; };
function render() {
  const fk = activeFk();
  mount(root, shell(h("div", { class: "split" }, infoPanel(), h("section", { class: "main", id: "step" }, S.step === 3 ? form() : calendar()))));
  pubTitle(t("pt.step", { n: S.step }) + " : " + (S.step === 3 ? t("form.title") : t("pt.date")), S.svc.name, CFG.name);
  if (S.step === 3) { focusNext = false; const n = $("#bk-name"); n && n.focus({ preventScroll: false }); return; }
  if (S.busy) return;
  if (S.flashFocus) { S.flashFocus = false; focusNext = false; const f = $("#flash"); if (f) return f.focus(); }
  if (fk) { const el = fk === "day" ? $('.cal button.day[tabindex="0"]') : $('[data-fk="' + fk + '"]'); if (el && !el.disabled) return el.focus({ preventScroll: true }); const d = $('.cal button.day[tabindex="0"]'); if (d) return d.focus({ preventScroll: true }); }
  focusStep();
}

/** Fuseau du visiteur : case à cocher (mémorisée) quand il diffère de celui de l'établissement. */
function tzBox() {
  const same = !MYTZ || MYTZ === CFG.tz;
  return h("div", { class: "tzline" }, icon("clock"), t("book.times_shown", { tz: tzLabel(CFG.tz) }),
    same ? null : h("label", { class: "tzchk" }, h("input", { type: "checkbox", "data-fk": "mytz", checked: myTzWanted(), on: { change: (e) => { try { localStorage.setItem("rdv.mytz", e.target.checked ? "1" : "0"); } catch { /* ignoré */ } render(); } } }), " " + t("book.my_tz", { tz: tzLabel(MYTZ) })));
}
const monthNameOf = (y, m) => fmt(Date.UTC(y, m - 1, 15), { month: "long", year: "numeric" }, "UTC");
const monthBounds = () => ({ min: todayKey().slice(0, 7), max: dayKey(Date.now() + S.svc.max_days_ahead * 864e5).slice(0, 7) });
/** Jours du mois affiché ayant des créneaux libres, ou complets avec liste d'attente (ordre croissant). */
function openDays() {
  const byDay = daysMap(), fullDays = CFG.waitlist ? fullMap() : new Map(), [yy, mm] = S.ym.split("-").map(Number), nd = new Date(Date.UTC(yy, mm, 0)).getUTCDate(), out = [];
  for (let d = 1; d <= nd; d++) { const key = `${S.ym}-${pad(d)}`; if (byDay.has(key) || fullDays.has(key)) out.push(key); }
  return out;
}
function dayCell(y, m, d, byDay, fullDays, tabKey) {
  const key = `${S.ym}-${pad(d)}`, has = byDay.has(key), isFull = !has && fullDays.has(key), today = key === todayKey();
  if (!has && !isFull) return h("div", { role: "gridcell", class: "cell", "aria-disabled": "true" }, h("span", { class: "day off" + (today ? " today" : "") }, String(d)));
  const when = fmtDay(zoned(y, m, d, 12, 0));
  return h("div", { role: "gridcell", class: "cell", "aria-selected": String(S.day === key) },
    h("button", { type: "button", class: "day" + (has ? " has" : "") + (isFull ? " full" : "") + (S.day === key ? " sel" : "") + (today ? " today" : ""), tabindex: key === tabKey ? "0" : "-1", "data-day": key, "data-fk": "day", "aria-current": today ? "date" : null,
      "aria-label": has ? pubPlural("book.day_slots", byDay.get(key).length, { date: when }) : t("book.day_full", { date: when }), on: { click: () => selectDay(key) } }, String(d)));
}
/** Clavier du calendrier : flèches, Début/Fin, Page précédente/suivante ; un seul arrêt de tabulation (tabindex itinérant). */
function calKeys(e) {
  const b = e.target.closest && e.target.closest("button.day"); if (!b) return;
  const keys = openDays(), i = keys.indexOf(b.dataset.day), num = (k) => +k.slice(8), n = num(b.dataset.day), [yy, mm] = S.ym.split("-").map(Number), lead = (new Date(Date.UTC(yy, mm - 1, 1)).getUTCDay() + 6) % 7, row = (k) => Math.floor((lead + num(k) - 1) / 7);
  let to = null;
  switch (e.key) {
    case "ArrowRight": to = keys[i + 1]; break;
    case "ArrowLeft": to = keys[i - 1]; break;
    case "ArrowDown": to = keys.find((k) => num(k) >= n + 7); break;
    case "ArrowUp": to = [...keys].reverse().find((k) => num(k) <= n - 7); break;
    case "Home": to = keys.find((k) => row(k) === row(b.dataset.day)); break;
    case "End": to = [...keys].reverse().find((k) => row(k) === row(b.dataset.day)); break;
    case "PageUp": e.preventDefault(); return shiftMonth(-1);
    case "PageDown": e.preventDefault(); return shiftMonth(1);
    default: return;
  }
  e.preventDefault();
  const next = to && $('.cal button.day[data-day="' + to + '"]'); if (!next) return;
  b.tabIndex = -1; next.tabIndex = 0; next.focus();
}
/** Liste des horaires du jour choisi : titre focalisable, groupe nommé ; un jour complet ne montre qu'un message. */
function timesPane() {
  const byDay = daysMap(), fullDays = CFG.waitlist ? fullMap() : new Map();
  const list = S.day && byDay.get(S.day), fullList = S.day && !byDay.has(S.day) && fullDays.get(S.day), mine = showMyTz();
  if (S.busy) return h("div", { class: "times" }, h("div", { class: "empty" }, t("common.loading")));
  if (!list && !fullList) return h("div", { class: "times" }, h("div", { class: "empty" }, icon("calendar"), h("span", {}, S.slots.length ? t("book.pick_day") : t("book.no_slots_month"))));
  return h("div", { class: "times", role: "group", "aria-labelledby": "times-title" }, h("h3", { id: "times-title", tabindex: "-1" }, fmtDay((list || fullList)[0].start)),
    list ? list.map((x) => h("button", { type: "button", class: "time", title: mine ? myTimeFull(x.start) : null, on: { click: () => { S.slot = x; S.flash = null; pick(); } } }, fmtTime(x.start), x.spots ? h("small", {}, t("book.spots", { n: x.spots })) : null, mine ? h("small", {}, myTime(x.start)) : null))
      : h("p", { class: "full-msg" }, icon("users"), h("span", {}, t("book.day_full_msg"))));
}
/** Choix d'un jour : mise à jour sur place (le bouton garde le focus des flèches), annonce du nombre de créneaux, focus sur le titre de la liste. */
function selectDay(key) {
  S.day = key; S.flash = null;
  for (const b of all(".cal button.day")) { const sel = b.dataset.day === key; b.classList.toggle("sel", sel); b.parentNode.setAttribute("aria-selected", String(sel)); b.tabIndex = sel ? 0 : -1; }
  $(".times").replaceWith(timesPane()); const fl = $("#flash"); if (fl) fl.remove();
  const wl = $("#wl-slot"); if (wl) mount(wl, waitlistBlock());
  const n = (daysMap().get(key) || []).length;
  pubAnnounce(n ? pubPlural("book.slots", n) : t("book.day_full_msg"));
  const ttl = $("#times-title"); if (ttl) ttl.focus();
}
/** Formulaire de liste d'attente seulement si le mois n'a aucun créneau ou si le jour choisi est complet. */
function waitlistBlock() {
  const byDay = daysMap(), fullDays = CFG.waitlist ? fullMap() : new Map();
  return CFG.waitlist && !S.busy && (!S.slots.length || (S.day && !byDay.has(S.day) && fullDays.has(S.day))) ? waitlist() : null;
}
function calendar() {
  const [y, m] = S.ym.split("-").map(Number);
  const byDay = daysMap(), fullDays = CFG.waitlist ? fullMap() : new Map();
  const monthName = monthNameOf(y, m);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // lundi = 0
  const nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const { min: minYm, max: maxYm } = monthBounds();
  const keys = openDays(), tabKey = keys.includes(S.day) ? S.day : keys[0];
  const dowRow = h("div", { role: "row" }, [1, 2, 3, 4, 5, 6, 7].map((d) => h("div", { role: "columnheader", class: "dow", "aria-label": fmt(Date.UTC(2024, 0, d), { weekday: "long" }, "UTC") }, fmt(Date.UTC(2024, 0, d), { weekday: "short" }, "UTC")))); // 1er janvier 2024 = lundi
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h("div", { role: "gridcell", class: "cell", "aria-hidden": "true" }));
  for (let d = 1; d <= nd; d++) cells.push(dayCell(y, m, d, byDay, fullDays, tabKey));
  while (cells.length % 7) cells.push(h("div", { role: "gridcell", class: "cell", "aria-hidden": "true" }));
  const grid = h("div", { class: "cal", role: "grid", "aria-label": monthName, on: { keydown: calKeys } }, dowRow);
  for (let i = 0; i < cells.length; i += 7) grid.append(h("div", { role: "row" }, cells.slice(i, i + 7)));
  const times = timesPane();
  return h("div", {}, S.flash ? h("div", { class: "notice err", id: "flash", tabindex: "-1" }, S.flash) : null, providerPicker(), h("h2", {}, t("book.choose_date")),
    h("div", { class: "pickgrid" }, h("div", {}, h("div", { class: "cal-head" }, h("h3", {}, monthName), h("div", { class: "cal-nav" },
      h("button", { type: "button", "data-fk": "prev", "aria-label": t("book.prev_month"), disabled: S.ym <= minYm, on: { click: () => shiftMonth(-1) } }, icon("left")), h("button", { type: "button", "data-fk": "next", "aria-label": t("book.next_month"), disabled: S.ym >= maxYm, on: { click: () => shiftMonth(1) } }, icon("right")))), grid), times),
    tzBox(), h("div", { id: "wl-slot" }, waitlistBlock()));
}
/** Choix du prestataire (services qui l'activent) : « Sans préférence » d'abord (par défaut), puis une carte par agenda proposé. */
function providerPicker() {
  const list = providersOf(S.svc);
  if (!list.length) return null;
  const card = (id, name, hint, p) => {
    const on = (S.resource || null) === id;
    const av = p && p.photo_url ? h("img", { class: "pav", src: p.photo_url, alt: "", width: 44, height: 44, loading: "lazy" }) : h("span", { class: "pav", "aria-hidden": "true" }, p ? initial(name) : icon("users"));
    return h("label", { class: "pcard" + (on ? " sel" : "") }, h("input", { type: "radio", name: "provider", value: id === null ? "" : String(id), "data-fk": "prov-" + (id === null ? "any" : id), checked: on, on: { change: async () => { S.resource = id; S.slot = null; S.day = null; S.slots = []; S.full = []; await pick(); } } }), av,
      h("span", { class: "ptxt" }, h("strong", {}, name), hint ? h("small", {}, hint) : null));
  };
  return h("fieldset", { class: "prov" }, h("legend", {}, t("provider.title")), h("div", { class: "pcards" },
    card(null, t("provider.any"), t("provider.any_hint"), null), list.map((p) => card(p.id, p.name, p.description, p))));
}
async function shiftMonth(d) {
  const [y, m] = S.ym.split("-").map(Number), n = new Date(Date.UTC(y, m - 1 + d, 1)), prev = S.ym, next = monthKey(n.getUTCFullYear(), n.getUTCMonth() + 1), { min, max } = monthBounds();
  if (next < min || next > max) return;
  S.ym = next;
  try { await loadMonth(); } catch (e) { S.ym = prev; return toast(e.message, true); }
  const bd = daysMap(); S.day = [...bd.keys()][0] || null; render();
  pubAnnounce(monthNameOf(n.getUTCFullYear(), n.getUTCMonth() + 1) + " : " + (bd.size ? pubPlural("book.month_days", bd.size) : t("book.no_slots_month")));
}

const dayLabel = (k) => { const [yy, mm, dd] = k.split("-").map(Number); return fmtDay(zoned(yy, mm, dd, 12, 0)); };
/** Liste d'attente publique : libellés visibles, titre relié au formulaire, résultat et erreurs annoncés puis focalisés. */
function waitlist() {
  const err = h("div", { id: "wl-err" }), status = h("div", { class: "wl-status", id: "wl-status", role: "status", tabindex: "-1" });
  const field = (id, label, input) => h("div", { class: "wl-f" }, h("label", { for: id }, label), input);
  const f = h("form", { class: "wl-form", on: { submit: async (e) => {
    e.preventDefault(); const d = new FormData(f), btn = f.querySelector("button[type=submit]"); btn.disabled = true; mount(err);
    try {
      await api("POST", "/api/public/waitlist", { slug: S.svc.slug, date: S.day || todayKey(), resource: S.resource || undefined, seats: +d.get("seats") || 1, name: d.get("name"), email: d.get("email"), website: d.get("website"), lang: I18N.lang, ticket: CFG.ticket });
      f.remove(); mount(status, icon("check"), t("wl.done")); status.focus();
    } catch (er) {
      btn.disabled = false; mount(err, notice(er.message)); $("#wl-err [role=alert]").scrollIntoView({ block: "nearest" });
      if (er.status !== 429) { try { CFG = await api("GET", "/api/public/config"); } catch { /* le formulaire reste utilisable */ } }
    }
  } } },
    S.svc.max_seats > 1 ? field("wl-seats", t("seats.label"), h("select", { id: "wl-seats", name: "seats" }, Array.from({ length: S.svc.max_seats }, (_, i) => h("option", { value: i + 1 }, i ? t("book.seats_n", { n: i + 1 }) : t("book.seat_one"))))) : null,
    field("wl-name", t("common.name"), h("input", { id: "wl-name", name: "name", required: true, maxLength: 120, autocomplete: "name" })),
    field("wl-email", t("common.email"), h("input", { id: "wl-email", name: "email", type: "email", required: true, autocomplete: "email" })),
    h("div", { class: "hp", "aria-hidden": "true" }, h("input", { name: "website", tabindex: "-1", autocomplete: "off" })), h("button", { type: "submit" }, t("wl.submit")));
  return h("section", { class: "notice wl", "aria-labelledby": "wl-title" }, h("div", { style: "flex:1" }, h("h3", { id: "wl-title" }, S.day ? t("wl.title_day", { date: dayLabel(S.day) }) : t("wl.title")),
    providerOf() ? h("div", { class: "muted small" }, t("wl.provider", { name: providerOf().name })) : null, f, err, status));
}

function seatPicker() {
  const s = S.svc, max = Math.min(s.max_seats || 1, S.slot.spots || s.max_seats || 1);
  if (max < 2) return null;
  const tot = h("span", { class: "muted small", id: "bk-total" }, s.price_cents > 0 ? money(s.price_cents, s.currency) : "");
  const sel = h("select", { id: "bk-seats", name: "seats", on: { change: () => { tot.textContent = s.price_cents > 0 ? `${sel.value} × ${money(s.price_cents, s.currency)} = ${money(s.price_cents * sel.value, s.currency)}` : ""; } } },
    Array.from({ length: max }, (_, i) => h("option", { value: i + 1 }, String(i + 1))));
  return h("div", { class: "seatpick" }, h("label", { for: "bk-seats" }, t("seats.label")), sel, " ", tot);
}
function form() {
  const s = S.svc;
  const opt = (label, required) => (required ? label : t("form.optional", { label }));
  const f = h("form", { id: "bk-form", on: { submit: submit } },
    h("h2", {}, t("form.title")), h("p", { class: "muted small" }, t("form.required_note")),
    h("div", { class: "chosen" }, icon("calendar"), fmtFull(S.slot.start), showMyTz() ? h("div", { class: "muted small" }, myTimeFull(S.slot.start)) : null, providerOf() ? h("div", { class: "muted small" }, t("provider.label") + " : " + providerOf().name) : null),
    seatPicker(),
    h("div", { class: "form-grid" },
      h("div", {}, h("label", { for: "bk-name" }, t("form.name")), h("input", { id: "bk-name", name: "name", required: true, minLength: 2, maxLength: 120, autocomplete: "name" })),
      h("div", {}, h("label", { for: "bk-email" }, t("form.email")), h("input", { id: "bk-email", name: "email", type: "email", required: true, autocomplete: "email" })),
      h("div", { class: "full" }, h("label", { for: "bk-phone" }, opt(t("form.phone"), s.require_phone)), h("input", { id: "bk-phone", name: "phone", type: "tel", required: s.require_phone, autocomplete: "tel", on: { input: () => phoneProblem(null) } }), h("div", { id: "bk-phone-err", class: "field-err" }),
        CFG.sms ? h("label", { class: "sms-consent", style: "font-weight:400;display:flex;align-items:flex-start;margin-top:8px" }, h("input", { type: "checkbox", name: "sms_consent", id: "bk-sms" }), t("form.sms_consent", { appointment: CFG.vocab.appointment })) : null,
        CFG.sms ? h("div", { class: "muted small" }, t("form.sms_hint")) : null),
      s.questions.map((q) => h("div", { class: "full" }, h("label", { for: "q-" + q.id }, opt(q.label, q.required)),
        q.type === "textarea" ? h("textarea", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, maxLength: 1000 })
          : q.type === "select" ? h("select", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, "aria-required": q.required ? "true" : null }, h("option", { value: "" }, "—"), (q.options || []).map((o) => h("option", {}, o)))
            : h("input", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, maxLength: 1000 }))),
      h("div", { class: "full" }, h("label", { for: "bk-notes" }, t("form.optional", { label: t("form.message") })), h("textarea", { id: "bk-notes", name: "notes", maxLength: 2000 }))),
    h("div", { class: "hp", "aria-hidden": "true" }, h("label", {}, t("form.honeypot")), h("input", { name: "website", tabindex: "-1", autocomplete: "off" })),
    h("p", { class: "muted small", style: "margin-top:14px" }, t("form.privacy")),
    h("div", { id: "bk-err" }), h("button", { class: "primary big", type: "submit" }, icon("check"), t("form.confirm")));
  restoreDraft(f);
  return f;
}
/** Saisie conservée quand le créneau est pris : les champs sont rendus à l'identique au créneau suivant. */
function draftOf(f) {
  const d = {}; for (const el of f.elements) { if (!el.name || el.name === "website") continue; d[el.name] = el.type === "checkbox" ? el.checked : el.value; }
  return d;
}
function restoreDraft(f) {
  for (const [k, v] of Object.entries(S.draft || {})) {
    const el = f.elements[k]; if (!el || v === undefined) continue;
    if (el.type === "checkbox") el.checked = !!v; else if (el.tagName !== "SELECT" || [...el.options].some((o) => o.value === v)) el.value = v;
  }
}
/** Erreur de téléphone liée au champ (aria-invalid, aria-describedby) ; null l'efface. */
function phoneProblem(msg) {
  const inp = $("#bk-phone"), box = $("#bk-phone-err"); if (!inp || !box) return;
  mount(box, msg || ""); inp.toggleAttribute("aria-invalid", !!msg); if (msg) { inp.setAttribute("aria-invalid", "true"); inp.setAttribute("aria-describedby", "bk-phone-err"); inp.focus(); } else inp.removeAttribute("aria-describedby");
}
async function submit(e) {
  e.preventDefault();
  const f = e.target, d = new FormData(f), btn = f.querySelector("button[type=submit]");
  const ph = String(d.get("phone") || "").trim();
  if (S.svc.require_phone && ph && ph.replace(/\D/g, "").length < 6) return phoneProblem(t("err.phone_invalid"));
  phoneProblem(null); mount($("#bk-err"));
  const answers = {}; for (const q of S.svc.questions) answers[q.id] = d.get("q_" + q.id) || "";
  btn.disabled = true;
  try {
    const r = await api("POST", "/api/public/bookings", { slug: S.svc.slug, start: S.slot.start, name: d.get("name"), email: d.get("email"), phone: d.get("phone"), sms_consent: CFG.sms ? d.get("sms_consent") === "on" : undefined, notes: d.get("notes"), answers, seats: +d.get("seats") || 1, offer: OFFER || undefined, resource: S.resource || undefined, website: d.get("website"), lang: I18N.lang, client_tz: showMyTz() ? MYTZ : undefined, ticket: CFG.ticket });
    MONTHS_CACHE.clear(); S.draft = null; done(r);
  } catch (err) {
    btn.disabled = false;
    if (err.status === 409) taken(f, err.message);
    else { mount($("#bk-err"), notice(err.message)); $("#bk-err").scrollIntoView({ block: "nearest" }); }
    if (err.status !== 429) { try { CFG = await api("GET", "/api/public/config"); } catch { /* le formulaire reste affiché */ } } // nouveau ticket (sauf si l'ancien reste valable)
  }
}
/** Créneau pris pendant la saisie : le formulaire reste, le message reste, un bouton ramène au choix du créneau avec la saisie conservée. */
function taken(f, msg) {
  MONTHS_CACHE.clear(); S.draft = draftOf(f);
  const text = msg + " " + t("book.draft_kept");
  const go = h("button", { type: "button", class: "primary", "aria-describedby": "bk-taken", on: { click: () => { S.slot = null; S.flash = text; S.flashFocus = true; pick(); } } }, t("book.pick_other"));
  mount($("#bk-err"), h("div", { class: "notice err", role: "alert" }, h("div", {}, h("div", { id: "bk-taken" }, text), h("div", { style: "margin-top:8px" }, go))));
  go.focus();
}
/** Statut du courriel (sent | not_sent | disabled) et lien de gestion persistant, à conserver. */
function mailStatusBlock(status, url, pending) {
  const key = status === "sent" ? (pending ? "pay.email_sent" : "done.email_sent") : status === "not_sent" ? "done.email_not_sent" : "done.email_disabled";
  const copy = h("button", { type: "button", on: { click: async () => { const f = $("#mg-link"); try { await navigator.clipboard.writeText(url); toast(t("done.link_copied")); } catch { if (f) { f.focus(); f.select(); } } } } }, t("done.link_copy"));
  return h("div", { class: "mailstatus" }, notice(t(key), status === "sent" ? "ok" : "warn"),
    h("label", { for: "mg-link", class: "small" }, t("done.link_label")), h("div", { class: "row fit" }, h("input", { id: "mg-link", type: "text", readonly: true, value: url, onfocus: (e) => e.target.select() }), copy));
}
function done(r) {
  const b = r.booking;
  const row = (ic, t0, sub) => h("div", { class: "r" }, icon(ic), h("div", {}, h("b", {}, t0), sub ? h("span", {}, sub) : null));
  mount(root, shell(h("div", { class: "ticket" },
    h("div", { class: "top" }, h("div", { class: "okmark" }, icon("check")), h("h2", { id: "done-title", tabindex: "-1" }, t(b.status === "pending_payment" ? "done.pending_title" : "done.title")), h("p", {}, (b.status === "pending_payment" ? "" : r.message))),
    h("div", { class: "perf" }),
    h("div", { class: "body" }, payBlock(b), h("div", { class: "rows" },
      row("sparkles", b.service.name, `${t("book.min", { n: b.service.duration_min })} · ${b.seats > 1 ? `${t("book.seats_n", { n: b.seats })} · ${money(b.total_cents, b.service.currency)}` : money(b.service.price_cents, b.service.currency)}`), row("calendar", fmtFull(b.start), showMyTz() ? myTimeFull(b.start) : null), row(LOCICON[b.service.location] || "pin", LOC[b.service.location], b.service.location_detail),
      b.provider ? row("user", b.provider.name, t("provider.label")) : null,
      b.visio_url ? row("video", t("done.visio"), h("a", { href: b.visio_url, rel: "noopener noreferrer" }, t("done.join"))) : null, row("key", t("done.ref"), h("span", { class: "ref" }, b.ref))),
      h("div", { class: "acts" }, h("a", { class: "btn primary", href: `/booking/${r.token}` }, icon("pencil"), t("done.manage")), b.status === "pending_payment" ? null : h("a", { class: "btn", href: `/booking/${r.token}/ics` }, icon("download"), t("done.calendar"))),
      mailStatusBlock(r.email_status || b.email_status || (CFG.email ? "sent" : "disabled"), r.manage_url || location.origin + "/booking/" + r.token, b.status === "pending_payment"),
      h("p", { class: "muted small", style: "margin:16px 0 0" }, t("done.keep"))))));
  pubTitle(t(b.status === "pending_payment" ? "done.pending_title" : "done.title"), b.service.name, CFG.name);
  pubScrollTop(); const ttl = $("#done-title"); if (ttl) ttl.focus({ preventScroll: true });
}
window.addEventListener("popstate", () => { S = null; route(); });
route().catch((e) => mount(root, h("main", { class: "card" }, notice(e.message))));
