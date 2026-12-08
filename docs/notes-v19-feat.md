# Notes v19-feat (fonctionnalités serveur + pages publiques)

Faits : n5, n6, n10, n11, n12, n13, n14. Aucun non fait. Tests : test/v19-feat.test.js (7).
- Migration 9 (db.js) : services.slot_step, bookings.late_payment. Rien d'autre.
- n5 : paiement tardif = annulée après payment_expires_at et jamais payée ; 200 + late_payment, audit payment.late, courriel notify_email. restore-paid : 409 si créneau pris (message clair). Confirmation sans lien de gestion (jeton d'origine non récupérable, volontairement non régénéré).
- n6 : docs/paiement.md. n13 : docs/integrations-admin.md ; src/integrations.js (cfg.mcp/webhooks/allowPrivateWebhooks/siem deviennent des accesseurs, env > réglage).
- n10 : 409 {count, code:"tz_change_confirm"} ; confirm:true ; audit settings.tz_changed.
- n11 : email_status (sent|not_sent|disabled) dans POST /api/public/bookings et GET /api/public/bookings/:token (booking.email_status) ; sent = envoyé ou en file.
- n12 : 409 {code:"template_confirm", items:[chaînes FR], details:[{type,name}], skipped}; services (et ressources) de même nom jamais dupliqués ; réponse 200 {created, skipped}.
- n14 : slot_step prime sur step_min ; waitlist et validation passent par slots.js, donc couverts.
- Tests existants adaptés : flow.test.js (confirm:true pour tz et modèle, nouveau contrat).
- Hors périmètre touché minimalement : secrets.js (clé « siem »), app.js, config.js (envLocked), locales.
