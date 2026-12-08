"use strict";
// Contrôle de lisibilité des secrets enregistrés (chiffrés avec le secret applicatif : .secret ou APP_SECRET).
// Si ce secret a changé (restauration sans le fichier d'origine), les valeurs chiffrées sont illisibles : on les liste, on ne plante pas.
const U = require("./util");

function make(app) {
  const { db, cfg, settings } = app;
  /** Noms (courts, sans valeur) des secrets illisibles ; lève si la configuration elle-même ne se lit pas. */
  function unreadable() {
    settings.all(); // JSON des réglages
    const out = [];
    if (app.mail.smtpUnreadable()) out.push("smtp");
    if (app.sms.secretUnreadable()) out.push("sms");
    for (const p of app.sso.unreadable()) out.push("sso_" + p);
    if (app.integrations.secretUnreadable()) out.push("siem");
    if (app.payment.secretUnreadable()) out.push("paiement_webhook");
    for (const r of db.prepare("SELECT url_enc FROM calendars_external").all()) if (U.tryDecrypt(cfg.secret, r.url_enc) === null) { out.push("calendriers_ics"); break; }
    for (const r of db.prepare("SELECT totp_secret FROM users WHERE totp_enabled=1 AND totp_secret IS NOT NULL").all()) if (U.tryDecrypt(cfg.secret, r.totp_secret) === null) { out.push("double_authentification"); break; }
    return out;
  }
  return { unreadable };
}
module.exports = { make };
