"use strict";
const root = $("#app");
const wtoken = location.pathname.split("/")[2];
const WL = { waiting: "en attente", offered: "place proposée", expired: "expirée", converted: "réservation effectuée", unsubscribed: "désinscrit(e)" };
async function load() {
  const D = await api("GET", `/api/public/waitlist/${encodeURIComponent(wtoken)}`);
  setTz(D.tz); document.title = D.name;
  const e = D.entry, active = e.status === "waiting" || e.status === "offered";
  const body = [h("h2", {}, `Liste d'attente — ${D.service ? D.service.name : ""}`), h("p", {}, `Jour demandé : ${e.date}${e.seats > 1 ? ` · ${e.seats} places` : ""}`), h("p", {}, h("span", { class: "badge" }, WL[e.status] || e.status))];
  if (e.status === "offered" && e.expires_at && e.expires_at > Date.now() && D.service) body.push(h("p", {}, `Votre place est retenue jusqu'au ${fmtFull(e.expires_at)}.`), h("a", { class: "btn primary", href: `/book/${D.service.slug}?date=${e.date}&offer=${encodeURIComponent(wtoken)}` }, "Réserver maintenant"));
  if (active) body.push(h("div", { style: "margin-top:16px" }, h("button", { class: "danger", on: { click: leave } }, "Me désinscrire de la liste d'attente")));
  else body.push(h("p", { class: "muted" }, "Plus aucun message ne vous sera envoyé pour cette attente."));
  mount(root, h("main", { class: "card" }, body));
}
async function leave() {
  try { await api("POST", `/api/public/waitlist/${encodeURIComponent(wtoken)}/unsubscribe`, {}); toast("Vous êtes désinscrit(e)."); await load(); } catch (e) { toast(e.message, true); }
}
load().catch((e) => mount(root, h("main", { class: "card" }, h("h1", {}, "Introuvable"), h("p", {}, e.message))));
