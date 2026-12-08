"use strict";
const root = $("#app");
const token = location.pathname.split("/")[2];
const qs = new URLSearchParams(location.search);
let D = null, pickFrom = null, pickDay = null, acted = false;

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
const row = (ic, t0, sub) => h("div", { class: "r" }, icon(ic), h("div", {}, h("b", {}, t0), sub ? h("span", {}, sub) : null));
function render() {
  const b = D.booking, ok = b.status === "confirmed", pend = b.status === "pending_payment", gone = b.status === "cancelled";
  mount(root, h("div", { class: "shell" }, h("header", { class: "topbar" }, h("div", { class: "badge-logo" }, initial(D.name)), h("div", {}, h("h1", {}, D.name)), h("div", { class: "grow" }), I18N.picker(relang)),
    h("div", { class: "ticket" },
      h("div", { class: "top" }, h("div", { class: "okmark" + (gone ? " bad" : "") }, icon(gone ? "x" : "check")), h("h2", {}, t("manage.title")),
        h("p", {}, h("span", { class: "badge " + b.status }, STATUS[b.status] || b.status))),
      h("div", { class: "perf" }),
      h("div", { class: "body" }, payBlock(b), h("div", { class: "rows" },
        row("sparkles", b.service.name, t("book.min", { n: b.service.duration_min }) + (b.seats > 1 ? " · " + t("book.seats_n", { n: b.seats }) : "")), row("calendar", fmtFull(b.start), b.client_tz && b.client_tz !== D.tz ? t("book.my_time", { time: fmt(b.start, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }, b.client_tz), tz: b.client_tz.replace(/_/g, " ") }) : null), row(LOCICON[b.service.location] || "pin", LOC[b.service.location], b.service.location_detail),
        b.provider ? row("user", b.provider.name, t("provider.label")) : null,
        b.visio_url && ok ? row("video", t("done.visio"), h("a", { href: b.visio_url, rel: "noopener noreferrer" }, t("done.join"))) : null, row("user", b.name), row("key", t("done.ref"), h("span", { class: "ref" }, b.ref))),
        ok || pend ? h("div", { class: "acts" }, ok ? h("a", { class: "btn", href: `/booking/${token}/ics` }, icon("download"), t("done.calendar")) : null,
          b.can_modify ? [h("button", { on: { click: () => { pickFrom = todayKey(); pickDay = null; showSlots(); } } }, icon("repeat"), t("manage.move")), h("button", { class: "danger", on: { click: cancel } }, icon("x"), t("manage.cancel"))] : null) : null,
        (ok || pend) && !b.can_modify && b.start > Date.now() ? h("p", { class: "muted small", style: "margin-top:14px" }, t("manage.locked", { n: b.cancel_limit_hours })) : null,
        D.self_erase ? h("p", { class: "muted small", style: "margin-top:18px" }, h("button", { class: "link", on: { click: erase } }, t("manage.erase"))) : null,
        h("div", { id: "mv" })))));
}
async function cancel() {
  if (!confirm(t("manage.confirm_cancel"))) return;
  try { const r = await api("POST", `/api/public/bookings/${token}/cancel`, {}); D.booking = r.booking; render(); toast(t("manage.cancelled_toast")); } catch (e) { toast(e.message, true); }
}
async function erase() {
  if (!confirm(t("manage.confirm_erase"))) return;
  try { await api("POST", `/api/public/bookings/${token}/erase`, { confirm: true }); mount(root, h("main", { class: "card" }, h("h1", {}, t("manage.erased_title")), h("p", {}, t("manage.erased_text")))); }
  catch (e) { toast(e.message, true); }
}
async function showSlots() {
  const box = $("#mv"); mount(box, h("p", { class: "muted" }, t("manage.searching")));
  try {
    const r = await api("GET", `/api/public/bookings/${token}/slots?from=${pickFrom}&days=14`);
    const by = new Map(); for (const x of r.slots) { const k = dayKey(x.start); (by.get(k) || by.set(k, []).get(k)).push(x); }
    if (!pickDay || !by.has(pickDay)) pickDay = [...by.keys()][0] || null;
    mount(box, h("div", { class: "perf", style: "margin:22px 0" }), h("h3", {}, t("manage.choose_new")),
      h("div", { class: "row fit", style: "margin-bottom:12px;flex-wrap:wrap" }, [...by.keys()].map((k) => h("button", { class: "time", style: "padding:7px 12px", "aria-pressed": String(k === pickDay), on: { click: () => { pickDay = k; showSlots(); } } }, fmtShortDay(by.get(k)[0].start)))),
      r.provider ? h("p", { class: "muted small" }, t("provider.only_slots", { name: r.provider.name })) : null,
      pickDay ? h("div", { class: "row fit", style: "flex-wrap:wrap" }, by.get(pickDay).map((x) => h("button", { class: "time", on: { click: () => move(x.start) } }, fmtTime(x.start)))) : h("div", {}, h("p", { class: "muted" }, t("manage.none_14")),
        r.provider ? h("div", { class: "notice" }, h("div", {}, t("manage.provider_none", { provider: r.provider.name }), h("div", { style: "margin-top:8px" }, h("a", { class: "btn", href: "/book/" + D.booking.service.slug }, t("manage.provider_new"))))) : null),
      h("div", { class: "row fit", style: "margin-top:14px" }, h("button", { on: { click: () => { pickFrom = addDaysKey(pickFrom, 14); pickDay = null; showSlots(); } } }, t("manage.next_14"), icon("right")), h("button", { class: "link", on: { click: () => mount(box) } }, t("manage.close"))));
  } catch (e) { mount(box, notice(e.message)); }
}
async function move(start) {
  try { const r = await api("POST", `/api/public/bookings/${token}/move`, { start }); D.booking = r.booking; render(); toast(t("manage.moved_toast")); window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { toast(e.message, true); showSlots(); }
}
load().catch((e) => mount(root, h("main", { class: "card" }, h("h1", {}, t("common.not_found")), h("p", {}, e.message))));
