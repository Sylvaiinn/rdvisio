"use strict";
// Contexte de langue de l'établissement : langue par défaut, vocabulaire et textes réglables rendus dans la langue demandée.
const I = require("./i18n");

function make(settings) {
  const defLang = () => I.normalize(settings.get("locale")) || I.FALLBACK;
  /** Langue effective : code pris en charge, sinon langue par défaut de l'établissement. */
  const pick = (code) => I.normalize(code) || defLang();
  /** Vocabulaire dans la langue demandée : texte d'usine traduit, texte personnalisé conservé dans la langue de l'établissement. */
  function vocab(lang) {
    const v = settings.get("vocab"), out = {};
    for (const f of ["client", "appointment", "provider"]) {
      const key = "vocab." + f, val = v && v[f];
      out[f] = I.localizedDefault(key, val, lang) !== val ? I.localizedDefault(key, val, lang) : lang === defLang() && val ? val : I.t(lang, key);
    }
    out.appointment_cap = I.capitalize(out.appointment);
    return out;
  }
  /** Réglage texte (confirm_text, tagline) : traduit s'il est resté au texte d'usine. */
  const text = (key, lang) => I.localizedDefault("default." + key, settings.get(key), lang);
  return { defLang, pick, vocab, text };
}
module.exports = { make };
