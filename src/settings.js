"use strict";
const DEFAULTS = {
  brand_name: "",            // vide = APP_NAME
  brand_color: "#2f6b4f",
  logo_url: "",
  tagline: "Prenez rendez-vous en ligne en quelques clics.",
  tz: "Europe/Paris",
  locale: "fr",
  email_layout: "sobre",
  vocab: { client: "client", appointment: "rendez-vous", provider: "professionnel" },
  confirm_text: "Merci, tout est enregistré.",
  footer: "",
  legal_url: "",
  public_enabled: true,
  reminders: [24, 2],
  cancel_limit_hours: 0,
  booking_rate_per_hour: 6,
  max_open_per_email: 3,
  jitsi_url: "https://meet.jit.si",
  notify_email: "",           // adresse du professionnel (copie des réservations)
  ical_token: "",
  waitlist_enabled: true,
  waitlist_mode: "all",       // « all » : tous les inscrits sont prévenus ; « first » : le premier inscrit reçoit la place, retenue pour lui
  waitlist_hold_hours: 24,    // mode « first » : durée de maintien de la place offerte (heures)
  show_powered_by: true,
  rgpd_purge_days: 0,         // RGPD : purge des rendez-vous terminés/annulés après N jours (0 = jamais)
  rgpd_anonymize: false,      // anonymiser au lieu de supprimer
  rgpd_ip_days: 0,            // purge de l'IP des réservations après N jours (0 = jamais)
  rgpd_waitlist_days: 0,      // purge de la liste d'attente après N jours (0 = jamais)
  rgpd_self_erase: false,     // lien « supprimer mes données » sur la page de gestion
  holiday_country: "",       // code pays de la liste intégrée (vide = aucun férié)
  holiday_reopened: [],       // identifiants de fériés laissés ouverts
  busy_enabled: false,        // occupation externe : import de calendriers ICS en lecture
  busy_refresh_min: 60,       // fréquence d'actualisation (15 min à 24 h)
  payment_enabled: false,     // paiement / acompte par lien externe (désactivé par défaut)
  payment_expiry_min: 60,     // minutes avant libération d'un créneau « en attente de paiement » (0 = jamais)
  busy_allow_private: false,  // autoriser les URL privées / HTTP (réseau local)
  update_check: false,        // vérifier les nouvelles versions sur GitHub (aucun appel sortant tant que faux)
  sms_enabled: false,         // messages courts par webhook sortant générique (désactivé par défaut)
  // Intégrations (n13) : équivalents des variables d'environnement MCP_ENABLED, WEBHOOKS_ENABLED, ALLOW_PRIVATE_WEBHOOKS, SIEM_URL.
  // La variable d'environnement, si elle est définie, garde la priorité. Modifiables seulement par /api/admin/integrations.
  mcp_enabled: true,          // vrai par défaut comme MCP_ENABLED (le serveur MCP exige de toute façon un jeton d'API)
  webhooks_enabled: false,
  webhooks_allow_private: false,
  siem_url: "",               // le secret SIEM est chiffré à part (siem_secret_enc) et n'est jamais relu
};
/** Réglages d'intégration : refusés par la route générique, réservés à /api/admin/integrations (audit, secrets masqués). */
const INTEGRATION_KEYS = ["mcp_enabled", "webhooks_enabled", "webhooks_allow_private", "siem_url"];
const VALIDATE = {
  brand_name: (v) => typeof v === "string" && v.length <= 80,
  brand_color: (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v),
  logo_url: (v) => typeof v === "string" && (v === "" || /^https:\/\/[^\s"'<>]+$/.test(v)) && v.length <= 500,
  tagline: (v) => typeof v === "string" && v.length <= 200,
  tz: (v) => require("./util").validTz(v),
  locale: (v) => require("./i18n").supported(v),
  email_layout: (v) => require("./emailtpl").LAYOUTS.includes(v),
  vocab: (v) => v && typeof v === "object" && Object.values(v).every((x) => typeof x === "string" && x.length <= 40),
  confirm_text: (v) => typeof v === "string" && v.length <= 500,
  footer: (v) => typeof v === "string" && v.length <= 300,
  legal_url: (v) => typeof v === "string" && (v === "" || /^https?:\/\/[^\s"'<>]+$/.test(v)),
  public_enabled: (v) => typeof v === "boolean",
  reminders: (v) => Array.isArray(v) && v.length <= 4 && v.every((x) => Number.isInteger(x) && x > 0 && x <= 720),
  cancel_limit_hours: (v) => Number.isInteger(v) && v >= 0 && v <= 720,
  booking_rate_per_hour: (v) => Number.isInteger(v) && v >= 1 && v <= 1000,
  max_open_per_email: (v) => Number.isInteger(v) && v >= 1 && v <= 100,
  jitsi_url: (v) => typeof v === "string" && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v),
  notify_email: (v) => typeof v === "string" && (v === "" || require("./util").validEmail(v)),
  waitlist_enabled: (v) => typeof v === "boolean",
  waitlist_mode: (v) => v === "all" || v === "first",
  waitlist_hold_hours: (v) => Number.isInteger(v) && v >= 1 && v <= 720,
  show_powered_by: (v) => typeof v === "boolean",
  rgpd_purge_days: (v) => v === 0 || (Number.isInteger(v) && v >= 30 && v <= 3650),
  rgpd_anonymize: (v) => typeof v === "boolean",
  rgpd_ip_days: (v) => v === 0 || (Number.isInteger(v) && v >= 1 && v <= 3650),
  rgpd_waitlist_days: (v) => v === 0 || (Number.isInteger(v) && v >= 1 && v <= 3650),
  rgpd_self_erase: (v) => typeof v === "boolean",
  holiday_country: (v) => typeof v === "string" && (v === "" || require("./holidays").validCountry(v)),
  holiday_reopened: (v) => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x)),
  busy_enabled: (v) => typeof v === "boolean",
  busy_refresh_min: (v) => Number.isInteger(v) && v >= 15 && v <= 1440,
  busy_allow_private: (v) => typeof v === "boolean",
  update_check: (v) => typeof v === "boolean",
  payment_enabled: (v) => typeof v === "boolean",
  payment_expiry_min: (v) => Number.isInteger(v) && v >= 0 && v <= 10080,
  sms_enabled: (v) => typeof v === "boolean",
  mcp_enabled: (v) => typeof v === "boolean",
  webhooks_enabled: (v) => typeof v === "boolean",
  webhooks_allow_private: (v) => typeof v === "boolean",
  siem_url: (v) => typeof v === "string" && v.length <= 500 && (v === "" || /^https?:\/\/[^\s"'<>@]+$/.test(v)),
};
function make(db) {
  const get = db.prepare("SELECT value FROM settings WHERE key=?");
  const put = db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  return {
    all() {
      const out = { ...DEFAULTS, vocab: { ...DEFAULTS.vocab } };
      for (const r of db.prepare("SELECT key,value FROM settings").all()) if (r.key in DEFAULTS) out[r.key] = JSON.parse(r.value);
      return out;
    },
    raw(k) { const r = get.get(k); return r ? JSON.parse(r.value) : null; },
    put(k, v) { put.run(k, JSON.stringify(v)); },
    del(k) { db.prepare("DELETE FROM settings WHERE key=?").run(k); },
    get(k) { const r = get.get(k); return r ? JSON.parse(r.value) : DEFAULTS[k]; },
    set(k, v) {
      if (k !== "ical_token" && !(k in VALIDATE)) throw Object.assign(new Error(`Réglage inconnu : ${k}`), { status: 400 });
      if (k !== "ical_token" && !VALIDATE[k](v)) throw Object.assign(new Error(`Valeur invalide pour ${k}`), { status: 400 });
      put.run(k, JSON.stringify(v));
    },
  };
}
module.exports = { make, DEFAULTS, VALIDATE, INTEGRATION_KEYS };
