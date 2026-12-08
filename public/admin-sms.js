"use strict";
/* Admin : messages courts par webhook sortant générique (activation, URL + secret, modèles par type et par langue, test). */
async function smsPage(el) {
  const C = await api("GET", "/api/admin/sms");
  const st = { type: "confirmation", lang: C.default_lang };
  const cur = () => C.templates[st.type][st.lang], def = () => C.defaults[st.type][st.lang];
  const label = (id) => C.types.find((x) => x.id === id).labels[I18N.lang] || id;
  const body = h("textarea", { name: "text", rows: 4, maxLength: C.max_len, style: "font-family:inherit" });
  const counterRef = () => body.setAttribute("aria-describedby", counterId); // le compteur décrit le champ sans annoncer chaque frappe
  const counterId = uid("cnt"), counter = h("div", { class: "muted small", id: counterId });
  const status = h("span", { class: "badge" }), prev = h("pre", { class: "mono", style: "white-space:pre-wrap" }), res = h("div", {});
  let timer = null, seq = 0;
  const count = () => { const n = Array.from(body.value).length; mount(counter, t("sms.counter", { n, max: C.max_len })); counter.style.color = n >= C.max_len ? "var(--danger, #b91c1c)" : ""; };
  async function refresh() {
    const n = ++seq;
    try { const r = await api("POST", "/api/admin/sms/preview", { type: st.type, lang: st.lang, text: body.value }); if (n === seq) { mount(prev, r.text); mount(res); } }
    catch (e) { if (n === seq) mount(res, notice(e.message)); }
  }
  const later = () => { count(); clearTimeout(timer); timer = setTimeout(refresh, 400); };
  const fill = () => { const c = cur(); body.value = c.text || def(); mount(status, c.custom ? t("am.custom") : t("am.default")); status.className = "badge " + (c.custom ? "ok" : "pending"); count(); refresh(); };
  counterRef(); body.addEventListener("input", later);
  const insert = (tok) => { const s = body.selectionStart ?? body.value.length; body.setRangeText(`{{${tok}}}`, s, body.selectionEnd ?? s, "end"); body.focus(); later(); };
  const save = () => run(async () => {
    const same = body.value.trim() === def().trim();
    await api("PUT", "/api/admin/sms/template", { type: st.type, lang: st.lang, text: same ? "" : body.value });
    Object.assign(cur(), { text: same ? "" : body.value, custom: !same }); toast(t("sms.saved")); fill();
  });
  const reset = async () => { if (!(await confirmBox(t("am.reset"), `${label(st.type)} : ${t("am.reset_confirm")}`, t("am.reset")))) return; run(async () => { await api("PUT", "/api/admin/sms/template", { type: st.type, lang: st.lang, reset: true }); Object.assign(cur(), { text: "", custom: false }); toast(t("am.reset_done")); fill(); }); };
  const types = h("div", { class: "chips-row" });
  const drawTypes = () => mount(types, C.types.map((x) => h("button", { type: "button", class: st.type === x.id ? "primary" : "ghost", "aria-pressed": String(st.type === x.id), style: "border:1px solid var(--line-strong)", on: { click: () => { st.type = x.id; drawTypes(); fill(); } } }, label(x.id))));
  drawTypes();
  const langSel = sel("lang", C.langs.map((l) => [l.code, l.name]), st.lang); langSel.addEventListener("change", () => { st.lang = langSel.value; fill(); });
  const chips = h("div", { class: "tokchips" }, C.tokens.map((k) => h("button", { type: "button", class: "ghost", style: "border:1px solid var(--line-strong)", on: { click: () => insert(k) } }, `{{${k}}}`)));

  const en = chk("sms_enabled", C.enabled, t("sms.enabled"));
  en.querySelector("input").addEventListener("change", (e) => run(async () => { await api("PUT", "/api/admin/settings", { sms_enabled: e.target.checked }); C.enabled = e.target.checked; toast(t("sms.config_saved")); }));
  const url = inp("url", C.url, { type: "url", maxLength: 500, placeholder: "https://…" }), secret = inp("secret", "", { id: "sms-secret", "aria-describedby": "sms-secret-h", type: "password", autocomplete: "new-password", maxLength: 200, placeholder: t("sms.secret_new") });
  const clear = chk("clear_secret", false, t("sms.secret_clear"));
  const secState = h("span", { class: "badge " + (C.secret_set ? "ok" : "pending") }, C.secret_set ? t("sms.secret_set") : t("sms.secret_unset"));
  const saveCfg = () => run(async () => {
    const r = await api("PUT", "/api/admin/sms/config", { url: url.value, secret: secret.value || undefined, clear_secret: clear.querySelector("input").checked });
    secret.value = ""; clear.querySelector("input").checked = false; mount(secState, r.secret_set ? t("sms.secret_set") : t("sms.secret_unset")); secState.className = "badge " + (r.secret_set ? "ok" : "pending"); toast(t("sms.config_saved"));
  });
  const to = inp("to", "", { type: "tel", autocomplete: "off", placeholder: "+33612345678" });
  const testRes = h("div", {});
  const test = () => run(async () => {
    mount(testRes, h("p", { class: "muted" }, "…"));
    const r = await api("POST", "/api/admin/sms/test", { to: to.value, type: st.type, lang: st.lang, text: body.value });
    mount(testRes, r.ok ? h("div", { class: "notice ok" }, icon("check"), t("sms.test_ok", { code: r.http_code })) : h("div", { class: "notice err" }, icon("alert"), t("sms.test_failed", { error: r.error || t("sms.http", { code: r.http_code }) })));
  });
  mount(el, pageHead(t("sms.title"), t("sms.subtitle")),
    h("div", { class: "card" }, en, h("p", { class: "muted small" }, t("sms.enabled_hint"))),
    h("div", { class: "card" }, h("h2", {}, t("sms.config")), field(t("sms.url"), url),
      h("div", { style: "margin-top:12px" }, h("label", { for: "sms-secret" }, t("sms.secret")), h("div", {}, t("sms.secret_state") + " ", secState), secret, clear, h("div", { class: "muted small", id: "sms-secret-h" }, t("sms.secret_hint"))),
      h("div", { class: "row fit", style: "margin:16px 0 22px" }, h("button", { class: "primary", on: { click: saveCfg } }, icon("check"), t("am.save"))),
      h("h3", {}, t("sms.format_title")), h("p", { class: "muted small" }, t("sms.format_hint"))),
    h("div", { class: "card" }, h("h2", {}, t("sms.templates")), types, h("div", { class: "row" }, field(t("am.lang"), langSel)),
      h("div", { class: "bar" }, h("strong", {}, label(st.type)), status), field(t("am.body"), body, t("sms.hint")), counter, lbl(t("am.tokens")), chips,
      lbl(t("sms.preview")), prev,
      h("div", { class: "row fit" }, h("button", { class: "primary", on: { click: save } }, icon("check"), t("am.save")), h("button", { on: { click: reset } }, icon("repeat"), t("am.reset"))), res),
    h("div", { class: "card" }, h("h2", {}, t("sms.test_title")), field(t("sms.test_to"), to), h("div", { class: "row fit" }, h("button", { on: { click: test } }, icon("mail"), t("sms.test_send"))), testRes),
    h("div", { class: "card" }, h("h2", {}, t("sms.queue")), C.queue.length ? h("table", {}, h("tbody", {}, C.queue.map((q) => h("tr", {}, h("td", { class: "mono" }, q.ref), h("td", {}, q.event), h("td", {}, q.status + (q.http_code ? " · " + t("sms.http", { code: q.http_code }) : "")), h("td", { class: "small muted" }, q.error || ""))))) : h("p", { class: "muted" }, t("sms.queue_empty"))));
  fill();
}
