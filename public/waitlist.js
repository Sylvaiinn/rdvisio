"use strict";
const root = $("#app");
const wtoken = location.pathname.split("/")[2];
let D = null, flash = null; // flash : résultat de la dernière action, annoncé puis focalisé
const statusLabel = (s) => { const k = "wlp.status." + s; const v = t(k); return v === k ? s : v; };
async function load() {
  await I18N.init();
  D = await api("GET", `/api/public/waitlist/${encodeURIComponent(wtoken)}`);
  setTz(D.tz);
  render();
}
async function relang() { D = await api("GET", `/api/public/waitlist/${encodeURIComponent(wtoken)}`); render(); }
function render() {
  const e = D.entry, active = e.status === "waiting" || e.status === "offered";
  const body = [h("div", { class: "wlp-head" }, h("h1", { class: "wlp-brand" }, D.name), I18N.picker(relang)),
    h("div", { id: "wlp-live", role: "status", tabindex: "-1" }, flash),
    h("h2", {}, t("wlp.title", { service: D.service ? D.service.name : "" })),
    h("p", {}, t("wlp.day", { date: fmtDayKey(e.date) }) + (e.seats > 1 ? " · " + t("book.seats_n", { n: e.seats }) : "")),
    e.provider ? h("p", {}, t("wlp.provider", { name: e.provider.name })) : null,
    h("p", {}, h("span", { class: "badge" }, statusLabel(e.status)))];
  if (e.status === "offered" && e.expires_at && e.expires_at > Date.now() && D.service) body.push(h("p", {}, t("wlp.held_until", { when: fmtFull(e.expires_at) })), h("a", { class: "btn primary", href: `/book/${D.service.slug}?date=${e.date}&offer=${encodeURIComponent(wtoken)}${e.resource_id ? "&resource=" + e.resource_id : ""}` }, t("wlp.book_now")));
  if (active) body.push(h("div", { style: "margin-top:16px" }, h("button", { class: "danger", on: { click: leave } }, t("wlp.leave"))));
  else body.push(h("p", { class: "muted" }, t("wlp.no_more")));
  mount(root, h("main", { class: "card" }, body));
  pubTitle(t("wlp.title", { service: D.service ? D.service.name : "" }), D.name);
}
async function leave() {
  if (!confirm(t("wlp.confirm_leave"))) return;
  try {
    await api("POST", `/api/public/waitlist/${encodeURIComponent(wtoken)}/unsubscribe`, {});
    flash = notice(t("wlp.left"), "ok"); await load(); flash = null;
  } catch (e) { mount($("#wlp-live"), notice(e.message)); }
  const live = $("#wlp-live"); if (live) live.focus();
}
load().catch((e) => mount(root, h("main", { class: "card" }, h("h1", {}, t("common.not_found")), h("p", {}, e.message))));
