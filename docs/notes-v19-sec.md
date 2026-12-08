# Notes v19 — périmètre sécurité (branche v19-sec)

Faits : CS-01 (updater : O_NOFOLLOW, temporaire créé par le script, fchmod, plus de .latest), CS-02, CS-03, CS-04 (SETUP_TOKEN), CS-05, CS-06, CS-07, CS-08, CS-10, CS-11, CS-12, CS-13, CS-15, CS-17, CS-19, CS-20.
Documentés seulement (docs/securite.md) : CS-09, CS-14, CS-16, CS-18, CS-21.
Parties non faites des IDs ci-dessus : CS-13 crypto.scrypt asynchrone (checkLocal est synchrone, appelé par le SSO) ; CS-17 clé ≥ 16 car. non imposée (README la recommande) et sauvegarde chiffrée par défaut non imposée ; CS-19 délai d'inactivité de session et CSP img-src ; CS-10 plages de documentation IPv4 (192.0.2/24, 198.51.100/24, 203.0.113/24) non bloquées (test/sms.test.js s'en sert).
Pour le CHANGELOG :
- Droit staff : le rôle staff perd l'export CSV des clients et la création/suppression d'indisponibilités globales (sans agenda) ; propriétaire et administrateur les gardent. Un jeton limité par service ne peut plus toucher aux exceptions, au balayage de la liste d'attente ni à la configuration globale.
- Connexion : plus de verrou global par adresse e-mail ; délai progressif par couple IP + compte.
- Nouveau format : hachés de mot de passe `scrypt$N$r$p$sel$hash` (anciens lus et refaits), sauvegardes chiffrées RDVB3, codes de secours 80 bits (anciens acceptés).
- Variables : SETUP_TOKEN, PW_SCRYPT_LOG2N (facultatives). Aucun nouveau réglage dans settings.js.
Migration : UN bloc ajouté en fin de MIGRATIONS (src/db.js) : `ALTER TABLE users ADD COLUMN totp_last_step INTEGER` (CS-08). À fusionner à la main avec les blocs des autres branches.
Hors périmètre touché, minimal : bookings.js (create : serviceRow/allowedServices), routes-public.js (3 lignes : service passé en option, needs_setup, erase en 2 temps), mail.js (eraseConfirm), rgpd.js (jeton), locales fr/en (7 clés chacune, insérées au milieu), public/admin.js (champ SETUP_TOKEN, maxLength du code 2FA 8→30), public/manage.js (erase en 2 temps).
Tests existants adaptés : backup-secret (RDVB3, code TOTP du pas suivant), flow (regex code de secours, TOTP), rgpd (suppression client avec jeton).
