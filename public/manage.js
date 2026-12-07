"use strict";
const root = $("#app");
const token = location.pathname.split("/")[2];
let D = null, pickFrom = null, pickDay = null;

async function load() {
  D = await api("GET", `/api/public/bookings/${token}`);
  setTz(D.tz); document.title = D.name;
  render();
}
const row = (ic, t, sub) => h("div", { class: "r" }, icon(ic), h("div", {}, h("b", {}, t), sub ? h("span", {}, sub) : null));
function render() {
  const b = D.booking, v = D.vocab, ok = b.status === "confirmed", gone = b.status === "cancelled";
  mount(root, h("div", { class: "shell" }, h("header", { class: "topbar" }, h("div", { class: "badge-logo" }, initial(D.name)), h("div", {}, h("h1", {}, D.name))),
    h("div", { class: "ticket" },
      h("div", { class: "top" }, h("div", { class: "okmark" + (gone ? " bad" : "") }, icon(gone ? "x" : "check")), h("h2", {}, `Votre ${v.appointment}`),
        h("p", {}, h("span", { class: "badge " + b.status }, STATUS[b.status] || b.status))),
      h("div", { class: "perf" }),
      h("div", { class: "body" }, h("div", { class: "rows" },
        row("sparkles", b.service.name, `${b.service.duration_min} min` + (b.seats > 1 ? ` · ${b.seats} places` : "")), row("calendar", fmtFull(b.start)), row(LOCICON[b.service.location] || "pin", LOC[b.service.location], b.service.location_detail),
        b.visio_url && ok ? row("video", "Visioconférence", h("a", { href: b.visio_url, rel: "noopener noreferrer" }, "Rejoindre la salle")) : null, row("user", b.name), row("key", "Référence", h("span", { class: "ref" }, b.ref))),
        ok ? h("div", { class: "acts" }, h("a", { class: "btn", href: `/booking/${token}/ics` }, icon("download"), "Ajouter à mon agenda"),
          b.can_modify ? [h("button", { on: { click: () => { pickFrom = todayKey(); pickDay = null; showSlots(); } } }, icon("repeat"), "Déplacer"), h("button", { class: "danger", on: { click: cancel } }, icon("x"), "Annuler")] : null) : null,
        ok && !b.can_modify && b.start > Date.now() ? h("p", { class: "muted small", style: "margin-top:14px" }, `Modification impossible moins de ${b.cancel_limit_hours} h avant le ${v.appointment}. Contactez-nous directement.`) : null,
        D.self_erase ? h("p", { class: "muted small", style: "margin-top:18px" }, h("button", { class: "link", on: { click: erase } }, "Supprimer mes données")) : null,
        h("div", { id: "mv" })))));
}
async function cancel() {
  if (!confirm("Confirmer l'annulation ?")) return;
  try { const r = await api("POST", `/api/public/bookings/${token}/cancel`, {}); D.booking = r.booking; render(); toast("Rendez-vous annulé."); } catch (e) { toast(e.message, true); }
}
async function erase() {
  if (!confirm("Supprimer définitivement vos données personnelles (tous vos rendez-vous passés ou annulés, votre inscription à la liste d'attente et les e-mails associés) ? Cette action est irréversible et ce lien cessera de fonctionner.")) return;
  try { await api("POST", `/api/public/bookings/${token}/erase`, { confirm: true }); mount(root, h("main", { class: "card" }, h("h1", {}, "Données supprimées"), h("p", {}, "Vos données personnelles ont été supprimées ou anonymisées."))); }
  catch (e) { toast(e.message, true); }
}
async function showSlots() {
  const box = $("#mv"); mount(box, h("p", { class: "muted" }, "Recherche des créneaux…"));
  try {
    const r = await api("GET", `/api/public/bookings/${token}/slots?from=${pickFrom}&days=14`);
    const by = new Map(); for (const x of r.slots) { const k = dayKey(x.start); (by.get(k) || by.set(k, []).get(k)).push(x); }
    if (!pickDay || !by.has(pickDay)) pickDay = [...by.keys()][0] || null;
    mount(box, h("div", { class: "perf", style: "margin:22px 0" }), h("h3", {}, "Choisissez un nouveau créneau"),
      h("div", { class: "row fit", style: "margin-bottom:12px;flex-wrap:wrap" }, [...by.keys()].map((k) => h("button", { class: "time", style: "padding:7px 12px", "aria-pressed": String(k === pickDay), on: { click: () => { pickDay = k; showSlots(); } } }, fmtShortDay(by.get(k)[0].start)))),
      pickDay ? h("div", { class: "row fit", style: "flex-wrap:wrap" }, by.get(pickDay).map((x) => h("button", { class: "time", on: { click: () => move(x.start) } }, fmtTime(x.start)))) : h("p", { class: "muted" }, "Aucun créneau sur ces 14 jours."),
      h("div", { class: "row fit", style: "margin-top:14px" }, h("button", { on: { click: () => { pickFrom = addDaysKey(pickFrom, 14); pickDay = null; showSlots(); } } }, "Quinze jours suivants", icon("right")), h("button", { class: "link", on: { click: () => mount(box) } }, "Fermer")));
  } catch (e) { mount(box, notice(e.message)); }
}
async function move(start) {
  try { const r = await api("POST", `/api/public/bookings/${token}/move`, { start }); D.booking = r.booking; render(); toast("Rendez-vous déplacé."); window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { toast(e.message, true); showSlots(); }
}
load().catch((e) => mount(root, h("main", { class: "card" }, h("h1", {}, "Introuvable"), h("p", {}, e.message))));
