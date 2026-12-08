"use strict";
const root = $("#app");
const token = location.pathname.split("/")[2];
const qs = new URLSearchParams(location.search);
let D = null, pickFrom = null, pickDay = null, pickSlot = null, MV = null, acted = false;

async function load() {
  await I18N.init();
  D = await api("GET", `/api/public/bookings/${token}`);
  // pas de choix explicite du visiteur : la langue de la réservation prime (la même que celle des courriels)
  if (!I18N.hasChoice && D.booking.lang && D.booking.lang !== I18N.lang && I18N.langs.some((l) => l.code === D.booking.lang)) { await I18N.init({ force: D.booking.lang }); D = await api("GET", `/api/public/bookings/${token}`); }
  I18N.setVocab(D.vocab); setTz(D.tz); document.title = D.name;
  render();
  // liens des boutons du courriel : ?do=cancel | ?do=move
  if (!acted && D.booking.can_modify) {
    acted = true;
    if (qs.get("do") === "move") { pickFrom = todayKey(); pickDay = null; showSlots(); } else if (qs.get("do") === "cancel") cancel();
  }
}
async function relang() { D = await api("GET", `/api/public/bookings/${token}`); I18N.setVocab(D.vocab); render(); }
/** Statut du courriel (sent | not_sent | disabled) et lien de gestion persistant, à conserver. */
function mailStatusBlock(status, url, pending) {
  const key = status === "sent" ? (pending ? "pay.email_sent" : "done.email_sent") : status === "not_sent" ? "done.email_not_sent" : "done.email_disabled";
  const copy = h("button", { type: "button", on: { click: async () => { const f = $("#mg-link"); try { await navigator.clipboard.writeText(url); toast(t("done.link_copied")); } catch { if (f) { f.focus(); f.select(); } } } } }, t("done.link_copy"));
  return h("div", { class: "mailstatus" }, notice(t(key), status === "sent" ? "ok" : "warn"),
    h("label", { for: "mg-link", class: "small" }, t("done.link_label")), h("div", { class: "row fit" }, h("input", { id: "mg-link", type: "text", readonly: true, value: url, onfocus: (e) => e.target.select() }), copy));
}
const row = (ic, t0, sub) => h("div", { class: "r" }, icon(ic), h("div", {}, h("b", {}, t0), sub ? h("span", {}, sub) : null));
function render() {
  const b = D.booking, ok = b.status === "confirmed", pend = b.status === "pending_payment", gone = b.status === "cancelled";
  mount(root, h("div", { class: "shell" }, pubSkip(), h("header", { class: "topbar" }, h("div", { class: "badge-logo" }, initial(D.name)), h("div", {}, h("h1", {}, D.name)), h("div", { class: "grow" }), I18N.picker(relang)),
    pubMain(h("div", { class: "ticket" },
      h("div", { class: "top" }, h("div", { class: "okmark" + (gone ? " bad" : "") }, icon(gone ? "x" : "check")), h("h2", { id: "mg-title", tabindex: "-1" }, t("manage.title")),
        h("p", {}, h("span", { class: "badge " + b.status }, STATUS[b.status] || b.status))),
      h("div", { class: "perf" }),
      h("div", { class: "body" }, payBlock(b), h("div", { class: "rows" },
        row("sparkles", b.service.name, t("book.min", { n: b.service.duration_min }) + (b.seats > 1 ? " · " + t("book.seats_n", { n: b.seats }) : "")), row("calendar", fmtFull(b.start), b.client_tz && b.client_tz !== D.tz ? t("book.my_time", { time: fmt(b.start, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }, b.client_tz), tz: tzLabel(b.client_tz, b.start) }) : null), row(LOCICON[b.service.location] || "pin", LOC[b.service.location], b.service.location_detail),
        b.provider ? row("user", b.provider.name, t("provider.label")) : null,
        b.visio_url && ok ? row("video", t("done.visio"), h("a", { href: b.visio_url, rel: "noopener noreferrer" }, t("done.join"))) : null, row("user", b.name), row("key", t("done.ref"), h("span", { class: "ref" }, b.ref))),
        ok || pend ? h("div", { class: "acts" }, ok ? h("a", { class: "btn", href: `/booking/${token}/ics` }, icon("download"), t("done.calendar")) : null,
          b.can_modify ? [h("button", { on: { click: () => { pickFrom = todayKey(); pickDay = null; showSlots("mv-title"); } } }, icon("repeat"), t("manage.move")), h("button", { class: "danger", on: { click: cancel } }, icon("x"), t("manage.cancel"))] : null) : null,
        ok || pend ? mailStatusBlock(b.email_status, location.origin + "/booking/" + token, pend) : null,
        (ok || pend) && !b.can_modify && b.start > Date.now() ? h("p", { class: "muted small", style: "margin-top:14px" }, t("manage.locked", { n: b.cancel_limit_hours })) : null,
        D.self_erase ? h("p", { class: "muted small", style: "margin-top:18px" }, h("button", { class: "link", on: { click: erase } }, t("manage.erase"))) : null,
        h("div", { id: "mv" }))))));
  pubTitle(t("manage.title"), b.service.name, D.name);
}
const focusTitle = () => { const el = $("#mg-title"); if (el) el.focus({ preventScroll: true }); };
async function cancel() {
  if (!confirm(t("manage.confirm_cancel"))) return;
  try { const r = await api("POST", `/api/public/bookings/${token}/cancel`, {}); D.booking = r.booking; render(); focusTitle(); toast(t("manage.cancelled_toast")); } catch (e) { toast(e.message, true); }
}
async function erase() {
  if (!confirm(t("manage.confirm_erase"))) return;
  const code = qs.get("erase");
  try {
    const r = await api("POST", `/api/public/bookings/${token}/erase`, code ? { confirm: true, code } : { confirm: true });
    // sans lien de confirmation : le serveur envoie d'abord un courriel à l'adresse de la réservation
    if (r && r.sent) { mount($("#mv"), h("div", { class: "notice", role: "status" }, h("div", {}, h("b", {}, t("manage.erase_sent_title")), h("p", {}, t("manage.erase_sent_text"))))); return; }
    mount(root, h("main", { class: "card" }, h("h1", {}, t("manage.erased_title")), h("p", {}, t("manage.erased_text")))); pubTitle(t("manage.erased_title"), D.name); }
  catch (e) { toast(e.message, true); }
}
async function showSlots(focus) {
  const box = $("#mv"); mount(box, h("p", { class: "muted", role: "status" }, t("manage.searching")));
  try {
    const r = await api("GET", `/api/public/bookings/${token}/slots?from=${pickFrom}&days=14`);
    const by = new Map(); for (const x of r.slots) { const k = dayKey(x.start); (by.get(k) || by.set(k, []).get(k)).push(x); }
    if (!pickDay || !by.has(pickDay)) pickDay = [...by.keys()][0] || null;
    MV = { r, by }; pickSlot = null; paintSlots(focus);
  } catch (e) { mount(box, notice(e.message)); }
}
/** Affichage des horaires : le créneau actuel est indiqué et non sélectionnable ; une heure se choisit, puis le déplacement se confirme. */
function paintSlots(focus) {
  const box = $("#mv"), { r, by } = MV, cur = D.booking.start;
  const slot = (x) => x.start === cur
    ? h("button", { type: "button", class: "time cur", disabled: true, "aria-label": fmtTime(x.start) + " : " + t("manage.current_mark") }, fmtTime(x.start), h("small", {}, t("manage.current_mark")))
    : h("button", { type: "button", class: "time", "data-fk": "t-" + x.start, "aria-pressed": String(!!pickSlot && pickSlot.start === x.start), on: { click: () => { pickSlot = x; paintSlots("confirm"); } } }, fmtTime(x.start));
  mount(box, h("div", { class: "perf", style: "margin:22px 0" }), h("h3", { id: "mv-title", tabindex: "-1" }, t("manage.choose_new")),
    h("p", { class: "curslot" }, t("manage.current", { when: fmtFull(cur) })),
    h("div", { class: "row fit", style: "margin-bottom:12px;flex-wrap:wrap" }, [...by.keys()].map((k) => h("button", { type: "button", class: "time", style: "padding:7px 12px", "data-fk": "d-" + k, "aria-pressed": String(k === pickDay), on: { click: () => { pickDay = k; pickSlot = null; paintSlots("d-" + k); } } }, fmtShortDay(by.get(k)[0].start)))),
    r.provider ? h("p", { class: "muted small" }, t("provider.only_slots", { name: r.provider.name })) : null,
    pickDay ? h("div", { class: "row fit", style: "flex-wrap:wrap" }, by.get(pickDay).map(slot)) : h("div", {}, h("p", { class: "muted" }, t("manage.none_14")),
      r.provider ? h("div", { class: "notice" }, h("div", {}, t("manage.provider_none", { provider: r.provider.name }), h("div", { style: "margin-top:8px" }, h("a", { class: "btn", href: "/book/" + D.booking.service.slug }, t("manage.provider_new"))))) : null),
    pickSlot ? h("div", { class: "notice mvconfirm", role: "group", "aria-labelledby": "mv-ask" }, h("div", {}, h("p", { id: "mv-ask" }, h("b", {}, t("manage.confirm_move"))),
      h("p", { id: "mv-from" }, t("manage.current", { when: fmtFull(cur) })), h("p", { id: "mv-to" }, h("b", {}, t("manage.new_slot", { when: fmtFull(pickSlot.start) }))),
      h("div", { class: "row fit mvnav" }, h("button", { type: "button", class: "primary", id: "mv-ok", "data-fk": "confirm", "aria-describedby": "mv-from mv-to", on: { click: (e) => { e.currentTarget.disabled = true; move(pickSlot.start); } } }, icon("check"), t("manage.confirm_move")),
        h("button", { type: "button", class: "link", on: { click: () => { const k = pickSlot.start; pickSlot = null; paintSlots("t-" + k); } } }, t("manage.pick_other"))))) : null,
    h("div", { class: "row fit mvnav", style: "margin-top:14px" }, h("button", { type: "button", on: { click: () => { pickFrom = addDaysKey(pickFrom, 14); pickDay = null; showSlots("mv-title"); } } }, t("manage.next_14"), icon("right")), h("button", { type: "button", class: "link", on: { click: () => { MV = null; pickSlot = null; mount(box); pubTitle(t("manage.title"), D.booking.service.name, D.name); focusTitle(); } } }, t("manage.close"))));
  pubTitle(t("manage.choose_new"), D.booking.service.name, D.name);
  if (focus === "confirm") { pubAnnounce(t("manage.new_slot", { when: fmtFull(pickSlot.start) })); const ok = $("#mv-ok"); if (ok) ok.focus(); return; }
  const el = focus === "mv-title" ? $("#mv-title") : focus && $('[data-fk="' + focus + '"]'); if (el) el.focus({ preventScroll: focus === "mv-title" ? false : true });
}
async function move(start) {
  try { const r = await api("POST", `/api/public/bookings/${token}/move`, { start }); D.booking = r.booking; MV = null; pickSlot = null; render(); focusTitle(); toast(t("manage.moved_toast")); pubScrollTop(); } catch (e) { toast(e.message, true); showSlots("mv-title"); }
}
load().catch((e) => mount(root, h("main", { class: "card" }, h("h1", {}, t("common.not_found")), h("p", {}, e.message))));
