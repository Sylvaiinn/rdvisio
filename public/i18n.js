"use strict";
/* Couche i18n navigateur. Les dictionnaires viennent du serveur (src/locales/<code>.json, repli fr déjà appliqué) :
   GET /api/i18n?lang=xx. Détection : choix du visiteur (localStorage) > langue du navigateur (Accept-Language) > langue de l'établissement. */
const I18N = (() => {
  const KEY = "rdv.lang";
  let lang = "fr", msgs = {}, langs = [], intl = "fr-FR", vocab = {};
  const stored = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const interp = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : m));
  const cap = (s) => (s ? s[0].toLocaleUpperCase(lang) + s.slice(1) : s);
  function t(key, vars) {
    const s = msgs[key];
    if (s === undefined) return key;
    return interp(s, { ...(vocab.appointment ? { appointment: vocab.appointment, appointment_cap: cap(vocab.appointment), client: vocab.client, provider: vocab.provider } : {}), ...vars });
  }
  async function init(opts = {}) {
    const forced = opts.force || document.documentElement.dataset.forceLang || "";
    const want = forced || stored();
    const r = await fetch("/api/i18n" + (want ? "?lang=" + encodeURIComponent(want) : ""), { headers: { accept: "application/json" }, credentials: "same-origin" });
    const d = await r.json();
    lang = d.lang; msgs = d.messages; langs = d.langs; intl = d.intl;
    document.documentElement.lang = lang;
    return lang;
  }
  async function set(code) { try { localStorage.setItem(KEY, code); } catch { /* stockage refusé : le choix vaut pour cette page seulement */ } return init({ force: code }); }
  /** Sélecteur de langue discret ; rien si une seule langue. `onChange` relance l'affichage. */
  function picker(onChange) {
    if (langs.length < 2) return null;
    const s = document.createElement("select");
    s.className = "lang-pick"; s.setAttribute("aria-label", t("lang.label")); s.title = t("lang.label");
    for (const l of langs) { const o = document.createElement("option"); o.value = l.code; o.textContent = l.name; o.selected = l.code === lang; s.append(o); }
    s.addEventListener("change", async () => { await set(s.value); if (onChange) await onChange(); const again = document.querySelector(".lang-pick"); if (again) again.focus(); }); // le focus revient sur le sélecteur reconstruit
    return s;
  }
  return { t, init, set, picker, setVocab: (v) => { vocab = v || {}; }, get lang() { return lang; }, get intl() { return intl; }, get langs() { return langs; }, get hasChoice() { return !!stored(); } };
})();
const t = I18N.t;
