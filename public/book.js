"use strict";
const root = $("#app");
const qs = new URLSearchParams(location.search);
if (qs.get("embed")) document.body.classList.add("embed");
let CFG = null, S = null; // S : état du parcours

const MONTHS_CACHE = new Map();
const OFFER = qs.get("offer") || ""; // lien personnel d'une offre de liste d'attente
const monthKey = (y, m) => `${y}-${pad(m)}`;
const firstOf = (key) => key + "-01";

/** Recharge la configuration (textes et vocabulaire dans la langue choisie) puis réaffiche. */
async function reload() { CFG = null; MONTHS_CACHE.clear(); await route(); }
function shell(...kids) {
  return h("div", { class: "shell" },
    h("header", { class: "topbar" }, brandBadge(CFG), h("div", {}, h("h1", {}, CFG.name), CFG.tagline && !S ? h("p", {}, CFG.tagline) : null), h("div", { class: "grow" }), I18N.picker(reload)),
    ...kids,
    h("footer", { class: "foot muted small" }, CFG.footer, CFG.footer && CFG.legal_url ? " · " : null, CFG.legal_url ? h("a", { href: CFG.legal_url, rel: "noopener noreferrer", target: "_blank" }, t("book.legal")) : null,
      CFG.powered_by ? h("div", {}, poweredBy()) : null));
}
function nav(path) { history.pushState({}, "", path + (qs.get("embed") ? "?embed=1" : "")); S = null; route(); }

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
  mount(root, shell(h("section", { class: "hero" }, h("h2", {}, t("book.choose_appointment")), h("p", {}, CFG.tagline)), h("div", { class: "svc-grid" }, cards)));
}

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
    h("button", { class: "link back", on: { click: () => (S.step === 3 && !qs.get("embed-lock") ? (S.slot = null, pick()) : nav("/book" + (CFG.services.length > 1 ? "?list=1" : ""))) } }, icon("left"), S.step === 3 ? t("book.change_time") : t("book.all_services")),
    h("h2", {}, s.name),
    h("div", { class: "meta" }, h("span", {}, icon("clock"), t("book.minutes", { n: s.duration_min })), h("span", {}, money(s.price_cents, s.currency)),
      h("span", {}, icon(LOCICON[s.location] || "pin"), LOC[s.location] + (s.location_detail ? " — " + s.location_detail : "")), s.visio ? h("span", {}, icon("video"), t("book.visio_link")) : null,
      s.capacity > 1 ? h("span", {}, icon("users"), t("book.capacity", { n: s.capacity })) : null),
    s.description ? h("p", { class: "desc" }, s.description) : null,
    h("p", { class: "muted small" }, s.cancel_limit_hours ? t("book.cancel_until", { n: s.cancel_limit_hours }) : t("book.cancel_anytime"), s.notice_hours >= 1 ? " " + t("book.notice", { n: s.notice_hours }) : ""),
    h("div", { class: "steps", "aria-hidden": "true" }, [1, 2, 3].map((i) => h("i", { class: i <= S.step ? "on" : "" }))));
}
function render() {
  mount(root, shell(h("div", { class: "split" }, infoPanel(), h("section", { class: "main", id: "main" }, S.step === 3 ? form() : calendar()))));
  if (S.step === 3) { const n = $("#bk-name"); n && n.focus({ preventScroll: false }); }
}

/** Fuseau du visiteur : case à cocher (mémorisée) quand il diffère de celui de l'établissement. */
function tzBox() {
  const same = !MYTZ || MYTZ === CFG.tz;
  return h("div", { class: "tzline" }, icon("clock"), t("book.times_shown", { tz: CFG.tz.replace(/_/g, " ") }),
    same ? null : h("label", { class: "tzchk" }, h("input", { type: "checkbox", checked: myTzWanted(), on: { change: (e) => { try { localStorage.setItem("rdv.mytz", e.target.checked ? "1" : "0"); } catch { /* ignoré */ } render(); } } }), " " + t("book.my_tz", { tz: MYTZ.replace(/_/g, " ") })));
}
function calendar() {
  const [y, m] = S.ym.split("-").map(Number);
  const byDay = daysMap(), fullDays = CFG.waitlist ? fullMap() : new Map();
  const monthName = fmt(Date.UTC(y, m - 1, 15), { month: "long", year: "numeric" }, "UTC");
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // lundi = 0
  const nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = todayKey(), minYm = today.slice(0, 7);
  const maxMs = Date.now() + S.svc.max_days_ahead * 864e5, maxYm = dayKey(maxMs).slice(0, 7);
  const dows = [1, 2, 3, 4, 5, 6, 7].map((d) => fmt(Date.UTC(2024, 0, d), { weekday: "short" }, "UTC")); // 1er janvier 2024 = lundi
  const grid = h("div", { class: "cal", role: "grid", "aria-label": monthName }, dows.map((d) => h("div", { class: "dow" }, d)));
  for (let i = 0; i < lead; i++) grid.append(h("div", { class: "day out" }));
  for (let d = 1; d <= nd; d++) {
    const key = `${S.ym}-${pad(d)}`, has = byDay.has(key), isFull = !has && fullDays.has(key), on = has || isFull;
    grid.append(h("button", { class: "day" + (has ? " has" : "") + (isFull ? " full" : "") + (S.day === key ? " sel" : "") + (key === today ? " today" : ""), disabled: !on, "aria-label": has ? fmtDay(zoned(y, m, d, 12, 0)) : t(isFull ? "book.day_full" : "book.day_unavailable", { date: fmtDay(zoned(y, m, d, 12, 0)) }), "aria-pressed": on ? String(S.day === key) : null, on: { click: () => { S.day = key; render(); } } }, String(d)));
  }
  const list = S.day && byDay.get(S.day), fullList = S.day && !byDay.has(S.day) && fullDays.get(S.day), mine = showMyTz();
  const times = h("div", { class: "times" }, list || fullList ? [h("h3", {}, fmtDay((list || fullList)[0].start)), (list || []).map((x) => h("button", { class: "time", title: mine ? myTimeFull(x.start) : null, on: { click: () => { S.slot = x; pick(); } } }, fmtTime(x.start), x.spots ? h("small", {}, t("book.spots", { n: x.spots })) : null, mine ? h("small", {}, myTime(x.start)) : null)),
      (fullList || []).map((x) => h("button", { class: "time", disabled: true, "aria-label": t("book.time_full", { time: fmtTime(x.start) }) }, fmtTime(x.start), h("small", {}, t("book.full"))))]
    : [h("div", { class: "empty" }, icon("calendar"), h("span", {}, S.slots.length ? t("book.pick_day") : t("book.no_slots_month")))]);
  const wl = CFG.waitlist && (!S.slots.length || (S.day && !byDay.has(S.day) && fullDays.has(S.day))) ? waitlist() : null; // seulement si le jour n'a plus aucun créneau libre
  return h("div", {}, providerPicker(), h("h2", {}, t("book.choose_date")),
    h("div", { class: "pickgrid" }, h("div", {}, h("div", { class: "cal-head" }, h("h3", {}, monthName), h("div", { class: "cal-nav" },
      h("button", { "aria-label": t("book.prev_month"), disabled: S.ym <= minYm, on: { click: () => shiftMonth(-1) } }, icon("left")), h("button", { "aria-label": t("book.next_month"), disabled: S.ym >= maxYm, on: { click: () => shiftMonth(1) } }, icon("right")))), grid), times),
    tzBox(), wl);
}
/** Choix du prestataire (services qui l'activent) : « Sans préférence » d'abord (par défaut), puis une carte par agenda proposé. */
function providerPicker() {
  const list = providersOf(S.svc);
  if (!list.length) return null;
  const card = (id, name, hint, p) => {
    const on = (S.resource || null) === id;
    const av = p && p.photo_url ? h("img", { class: "pav", src: p.photo_url, alt: "", width: 44, height: 44, loading: "lazy" }) : h("span", { class: "pav", "aria-hidden": "true" }, p ? initial(name) : icon("users"));
    return h("label", { class: "pcard" + (on ? " sel" : "") }, h("input", { type: "radio", name: "provider", value: id === null ? "" : String(id), checked: on, on: { change: async () => { S.resource = id; S.slot = null; S.day = null; render(); await pick(); } } }), av,
      h("span", { class: "ptxt" }, h("strong", {}, name), hint ? h("small", {}, hint) : null));
  };
  return h("fieldset", { class: "prov" }, h("legend", {}, t("provider.title")), h("div", { class: "pcards", role: "radiogroup" },
    card(null, t("provider.any"), t("provider.any_hint"), null), list.map((p) => card(p.id, p.name, p.description, p))));
}
async function shiftMonth(d) { const [y, m] = S.ym.split("-").map(Number); const n = new Date(Date.UTC(y, m - 1 + d, 1)); S.ym = monthKey(n.getUTCFullYear(), n.getUTCMonth() + 1); S.day = null; render(); try { await loadMonth(); } catch (e) { return toast(e.message, true); } const bd = daysMap(); S.day = [...bd.keys()][0] || null; render(); }

const dayLabel = (k) => { const [yy, mm, dd] = k.split("-").map(Number); return fmtDay(zoned(yy, mm, dd, 12, 0)); };
function waitlist() {
  const f = h("form", { class: "notice", on: { submit: async (e) => {
    e.preventDefault(); const d = new FormData(f);
    try { await api("POST", "/api/public/waitlist", { slug: S.svc.slug, date: S.day || todayKey(), resource: S.resource || undefined, seats: +d.get("seats") || 1, name: d.get("name"), email: d.get("email"), website: d.get("website"), lang: I18N.lang, ticket: CFG.ticket }); mount(f, icon("check"), t("wl.done")); }
    catch (err) { toast(err.message, true); CFG = await api("GET", "/api/public/config"); }
  } } }, h("div", { style: "flex:1" }, h("strong", {}, S.day ? t("wl.title_day", { date: dayLabel(S.day) }) : t("wl.title")), providerOf() ? h("div", { class: "muted small" }, t("wl.provider", { name: providerOf().name })) : null, h("div", { class: "row mid", style: "margin-top:8px" }, S.svc.max_seats > 1 ? h("select", { name: "seats", "aria-label": t("seats.label") }, Array.from({ length: S.svc.max_seats }, (_, i) => h("option", { value: i + 1 }, i ? t("book.seats_n", { n: i + 1 }) : t("book.seat_one")))) : null, h("input", { name: "name", placeholder: t("common.name"), required: true, "aria-label": t("common.name") }), h("input", { name: "email", type: "email", placeholder: t("common.email"), required: true, "aria-label": t("common.email") }),
    h("div", { class: "hp", "aria-hidden": "true" }, h("input", { name: "website", tabindex: "-1", autocomplete: "off" })), h("button", {}, t("wl.submit")))));
  return f;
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
    h("h2", {}, t("form.title")),
    h("div", { class: "chosen" }, icon("calendar"), fmtFull(S.slot.start), showMyTz() ? h("div", { class: "muted small" }, myTimeFull(S.slot.start)) : null, providerOf() ? h("div", { class: "muted small" }, t("provider.label") + " : " + providerOf().name) : null),
    seatPicker(),
    h("div", { class: "form-grid" },
      h("div", {}, h("label", { for: "bk-name" }, t("form.name")), h("input", { id: "bk-name", name: "name", required: true, minLength: 2, maxLength: 120, autocomplete: "name" })),
      h("div", {}, h("label", { for: "bk-email" }, t("form.email")), h("input", { id: "bk-email", name: "email", type: "email", required: true, autocomplete: "email" })),
      h("div", { class: "full" }, h("label", { for: "bk-phone" }, opt(t("form.phone"), s.require_phone)), h("input", { id: "bk-phone", name: "phone", type: "tel", required: s.require_phone, autocomplete: "tel" }),
        CFG.sms ? h("label", { class: "sms-consent", style: "font-weight:400;display:flex;align-items:flex-start;margin-top:8px" }, h("input", { type: "checkbox", name: "sms_consent", id: "bk-sms" }), t("form.sms_consent", { appointment: CFG.vocab.appointment })) : null,
        CFG.sms ? h("div", { class: "muted small" }, t("form.sms_hint")) : null),
      s.questions.map((q) => h("div", { class: "full" }, h("label", { for: "q-" + q.id }, opt(q.label, q.required)),
        q.type === "textarea" ? h("textarea", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, maxLength: 1000 })
          : q.type === "select" ? h("select", { id: "q-" + q.id, name: "q_" + q.id, required: q.required }, h("option", { value: "" }, "—"), (q.options || []).map((o) => h("option", {}, o)))
            : h("input", { id: "q-" + q.id, name: "q_" + q.id, required: q.required, maxLength: 1000 }))),
      h("div", { class: "full" }, h("label", { for: "bk-notes" }, t("form.optional", { label: t("form.message") })), h("textarea", { id: "bk-notes", name: "notes", maxLength: 2000 }))),
    h("div", { class: "hp", "aria-hidden": "true" }, h("label", {}, t("form.honeypot")), h("input", { name: "website", tabindex: "-1", autocomplete: "off" })),
    h("p", { class: "muted small", style: "margin-top:14px" }, t("form.privacy")),
    h("div", { id: "bk-err" }), h("button", { class: "primary big", type: "submit" }, icon("check"), t("form.confirm")));
  return f;
}
async function submit(e) {
  e.preventDefault();
  const f = e.target, d = new FormData(f), btn = f.querySelector("button[type=submit]");
  const answers = {}; for (const q of S.svc.questions) answers[q.id] = d.get("q_" + q.id) || "";
  btn.disabled = true;
  try {
    const r = await api("POST", "/api/public/bookings", { slug: S.svc.slug, start: S.slot.start, name: d.get("name"), email: d.get("email"), phone: d.get("phone"), sms_consent: CFG.sms ? d.get("sms_consent") === "on" : undefined, notes: d.get("notes"), answers, seats: +d.get("seats") || 1, offer: OFFER || undefined, resource: S.resource || undefined, website: d.get("website"), lang: I18N.lang, client_tz: showMyTz() ? MYTZ : undefined, ticket: CFG.ticket });
    MONTHS_CACHE.clear(); done(r);
  } catch (err) {
    mount($("#bk-err"), notice(err.message)); btn.disabled = false;
    CFG = await api("GET", "/api/public/config");
    if (err.status === 409) { MONTHS_CACHE.clear(); S.slot = null; setTimeout(() => pick(), 1600); }
  }
}
function done(r) {
  const b = r.booking;
  const row = (ic, t0, sub) => h("div", { class: "r" }, icon(ic), h("div", {}, h("b", {}, t0), sub ? h("span", {}, sub) : null));
  mount(root, shell(h("div", { class: "ticket" },
    h("div", { class: "top" }, h("div", { class: "okmark" }, icon("check")), h("h2", {}, t(b.status === "pending_payment" ? "done.pending_title" : "done.title")), h("p", {}, (b.status === "pending_payment" ? "" : r.message + " ") + (CFG.email ? t(b.status === "pending_payment" ? "pay.email_sent" : "done.email_sent") : ""))),
    h("div", { class: "perf" }),
    h("div", { class: "body" }, payBlock(b), h("div", { class: "rows" },
      row("sparkles", b.service.name, `${t("book.min", { n: b.service.duration_min })} · ${b.seats > 1 ? `${t("book.seats_n", { n: b.seats })} · ${money(b.total_cents, b.service.currency)}` : money(b.service.price_cents, b.service.currency)}`), row("calendar", fmtFull(b.start), showMyTz() ? myTimeFull(b.start) : null), row(LOCICON[b.service.location] || "pin", LOC[b.service.location], b.service.location_detail),
      b.provider ? row("user", b.provider.name, t("provider.label")) : null,
      b.visio_url ? row("video", t("done.visio"), h("a", { href: b.visio_url, rel: "noopener noreferrer" }, t("done.join"))) : null, row("key", t("done.ref"), h("span", { class: "ref" }, b.ref))),
      h("div", { class: "acts" }, h("a", { class: "btn primary", href: `/booking/${r.token}` }, icon("pencil"), t("done.manage")), b.status === "pending_payment" ? null : h("a", { class: "btn", href: `/booking/${r.token}/ics` }, icon("download"), t("done.calendar"))),
      h("p", { class: "muted small", style: "margin:16px 0 0" }, t("done.keep") + (CFG.email ? t("done.keep_email") : ""))))));
  window.scrollTo({ top: 0, behavior: "smooth" });
}
window.addEventListener("popstate", () => { S = null; route(); });
route().catch((e) => mount(root, h("main", { class: "card" }, notice(e.message))));
