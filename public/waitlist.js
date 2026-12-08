"use strict";
const root = $("#app");
const wtoken = location.pathname.split("/")[2];
let D = null;
const statusLabel = (s) => { const k = "wlp.status." + s; const v = t(k); return v === k ? s : v; };
async function load() {
  await I18N.init();
  D = await api("GET", `/api/public/waitlist/${encodeURIComponent(wtoken)}`);
  setTz(D.tz); document.title = D.name;
  render();
}
async function relang() { D = await api("GET", `/api/public/waitlist/${encodeURIComponent(wtoken)}`); render(); }
function render() {
  const e = D.entry, active = e.status === "waiting" || e.status === "offered";
  const body = [h("div", { style: "display:flex;justify-content:flex-end" }, I18N.picker(relang)),
    h("h2", {}, t("wlp.title", { service: D.service ? D.service.name : "" })),
    h("p", {}, t("wlp.day", { date: e.date }) + (e.seats > 1 ? " · " + t("book.seats_n", { n: e.seats }) : "")),
    e.provider ? h("p", {}, t("wlp.provider", { name: e.provider.name })) : null,
    h("p", {}, h("span", { class: "badge" }, statusLabel(e.status)))];
  if (e.status === "offered" && e.expires_at && e.expires_at > Date.now() && D.service) body.push(h("p", {}, t("wlp.held_until", { when: fmtFull(e.expires_at) })), h("a", { class: "btn primary", href: `/book/${D.service.slug}?date=${e.date}&offer=${encodeURIComponent(wtoken)}${e.resource_id ? "&resource=" + e.resource_id : ""}` }, t("wlp.book_now")));
  if (active) body.push(h("div", { style: "margin-top:16px" }, h("button", { class: "danger", on: { click: leave } }, t("wlp.leave"))));
  else body.push(h("p", { class: "muted" }, t("wlp.no_more")));
  mount(root, h("main", { class: "card" }, body));
}
async function leave() {
  try { await api("POST", `/api/public/waitlist/${encodeURIComponent(wtoken)}/unsubscribe`, {}); toast(t("wlp.left")); await load(); } catch (e) { toast(e.message, true); }
}
load().catch((e) => mount(root, h("main", { class: "card" }, h("h1", {}, t("common.not_found")), h("p", {}, e.message))));
