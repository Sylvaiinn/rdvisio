"use strict";
/* Admin : modèles de courriel (style global, textes par type de message et par langue, aperçu en direct, envoi de test). */
async function mailtplPage(el) {
  const C = await api("GET", "/api/admin/email/config");
  const st = { type: "confirmation", lang: C.default_lang, service: "", layout: C.layout };
  const cur = () => C.templates[st.type][st.lang], def = () => C.defaults[st.type][st.lang];
  const label = (id) => C.types.find((x) => x.id === id).labels[I18N.lang] || id;
  const subject = h("input", { name: "subject", maxLength: 200 }), body = h("textarea", { name: "body", rows: 12, maxLength: 5000, style: "font-family:inherit" });
  const frame = h("iframe", { class: "mailprev", title: t("am.preview"), sandbox: "" });
  const status = h("span", { class: "badge" }), res = h("div", {});
  let timer = null, seq = 0;
  const fill = () => { const c = cur(); subject.value = c.subject || def().subject; body.value = c.body || def().body; mount(status, c.custom ? t("am.custom") : t("am.default")); status.className = "badge " + (c.custom ? "ok" : "pending"); refresh(); };
  const payload = () => ({ type: st.type, lang: st.lang, layout: st.layout, subject: subject.value, body: body.value, service_id: st.service || undefined });
  async function refresh() {
    const n = ++seq;
    try { const r = await api("POST", "/api/admin/email/preview", payload()); if (n === seq) { frame.src = r.url; mount(res); } }
    catch (e) { if (n === seq) mount(res, notice(e.message)); }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 400); };
  subject.addEventListener("input", later); body.addEventListener("input", later);
  const insert = (tok) => { const a = document.activeElement === subject ? subject : body; const s = a.selectionStart ?? a.value.length; a.setRangeText(`{{${tok}}}`, s, a.selectionEnd ?? s, "end"); a.focus(); later(); };
  const isDef = (v, d) => v.trim() === d.trim();
  const save = () => run(async () => {
    // un champ identique au texte d'usine n'est pas stocké : il continue de suivre les mises à jour du produit
    await api("PUT", "/api/admin/email/template", { type: st.type, lang: st.lang, subject: isDef(subject.value, def().subject) ? "" : subject.value, body: isDef(body.value, def().body) ? "" : body.value });
    const c = cur(); c.subject = isDef(subject.value, def().subject) ? "" : subject.value; c.body = isDef(body.value, def().body) ? "" : body.value; c.custom = !!(c.subject || c.body);
    toast(t("am.saved")); fill();
  });
  const reset = async () => { if (!(await confirmBox(t("am.reset"), `${label(st.type)} : ${t("am.reset_confirm")}`, t("am.reset")))) return; run(async () => { await api("PUT", "/api/admin/email/template", { type: st.type, lang: st.lang, reset: true }); Object.assign(cur(), { subject: "", body: "", custom: false }); toast(t("am.reset_done")); fill(); }); };
  const test = () => run(async () => {
    mount(res, h("p", { class: "muted" }, "…")); const r = await api("POST", "/api/admin/email/test", payload());
    mount(res, r.ok ? h("div", { class: "notice ok" }, icon("check"), t("am.test_sent", { to: r.to })) : h("div", { class: "notice err" }, icon("alert"), t("am.test_failed", { error: r.error })));
  });
  const types = h("div", { class: "chips-row" });
  const drawTypes = () => mount(types, C.types.map((x) => h("button", { type: "button", class: st.type === x.id ? "primary" : "ghost", "aria-pressed": String(st.type === x.id), style: "border:1px solid var(--line-strong)", on: { click: () => { st.type = x.id; drawTypes(); fill(); } } }, label(x.id))));
  drawTypes();
  const layoutSel = sel("layout", C.layouts.map((l) => [l, t("am.layout." + l)]), C.layout); layoutSel.setAttribute("aria-label", t("am.layout"));
  layoutSel.addEventListener("change", () => { st.layout = layoutSel.value; refresh(); });
  const langSel = sel("lang", C.langs.map((l) => [l.code, l.name]), st.lang); langSel.addEventListener("change", () => { st.lang = langSel.value; fill(); });
  const svcSel = sel("service", [["", t("am.service_all")], ...C.services.map((s) => [s.id, s.name])], ""); svcSel.addEventListener("change", () => { st.service = svcSel.value; refresh(); });
  const chips = h("div", { class: "tokchips" }, C.tokens.map((k) => h("button", { type: "button", class: "ghost", style: "border:1px solid var(--line-strong)", title: k === "provider_name" ? t("am.tok.provider_name") : null, on: { click: () => insert(k) } }, `{{${k}}}`)));
  mount(el, pageHead(t("am.title"), t("am.subtitle")),
    h("div", { class: "card" }, h("h2", {}, t("am.layout")), h("div", { class: "row fit mid" }, layoutSel, h("button", { class: "primary", on: { click: () => run(async () => { await api("PUT", "/api/admin/settings", { email_layout: layoutSel.value }); C.layout = layoutSel.value; toast(t("am.layout_saved")); }) } }, icon("check"), t("am.save"))), h("p", { class: "muted small" }, t("am.layout_hint"))),
    h("div", { class: "card" }, types, h("div", { class: "row" }, field(t("am.lang"), langSel), field(t("am.service"), svcSel)),
      h("div", { class: "cols" }, h("div", {}, h("div", { class: "bar" }, h("strong", {}, label(st.type)), status), field(t("am.subject"), subject), field(t("am.body"), body, t("am.body_hint")), lbl(t("am.tokens")), chips,
        h("div", { class: "row fit" }, h("button", { class: "primary", on: { click: save } }, icon("check"), t("am.save")), h("button", { on: { click: reset } }, icon("repeat"), t("am.reset")), h("button", { disabled: !C.smtp, on: { click: test } }, icon("mail"), t("am.test"))), res),
        h("div", {}, lbl(t("am.preview")), frame))));
  fill();
}
