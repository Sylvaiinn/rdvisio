# Notes fix-srv (serveur, CLI, courriels HTML) — branche fix-srv, tests : test/fix-srv.test.js (15)

Corrigés : fonctionnel B1, B2 (2)(3)(4), M1, M4, m2, m3, m4, m5, m6, m8, m9, m10, m12, m19, m20 ;
accessibilité §3 (C1 liens assombris, C2 alt vide, C3 h1, C4 texte secondaire #5b6472) ; ergonomie m19 (gzip/br, ETag, immutable) ; README.

Non corrigés : B2 (1) (secret dans la sauvegarde : décision séparée) ; M2, M3 (hors mission) ; m7, m11, m13-m18, m21-m23 (hors mission ou autres périmètres) ;
C5/C6 (conformes ou hors périmètre) ; chargement différé des écrans admin (public/*.js) ; SEED_DEMO : absent du dépôt 1.7.0, rien à retirer.

API / comportements à connaître (pour le sous-agent admin) :
- GET /api/admin/update : nouveau champ `backup: { auto, encrypted, last: { at, name, encrypted } | null }`.
- GET /api/admin/settings : `env.unreadable_secrets` (smtp, sms, sso_oidc, sso_google, paiement_webhook, calendriers_ics, double_authentification).
- GET /api/admin/smtp, vues SMS et SSO : `secret_unreadable: true` + `message` si le secret est illisible ; calendriers : `url_unreadable`.
- /healthz : 503 `{ok:false,error}` si secret illisible ; une ligne `type:health` au journal à chaque changement.
- Nouvelles clés fr/en : err.name_too_long, phone_too_long, notes_too_long, booking_past, answer_invalid, waitlist_past, waitlist_not_full, email_ascii ; wlm.at.

Tests existants modifiés (comportement voulu) : flow, provider-choice (x2) remplissent le jour avant l'inscription en liste d'attente (m10) ;
email-html, integrations, policies, payment antidatent la réservation (M1 : pas de rappel pour une réservation faite dans la fenêtre).
Vérification visuelle : courriels des 3 mises en page, bureau 900 px et mobile 380 px, couleur claire (#e8b923) : liens et boutons lisibles.
Douteux : le nombre de tests du README (246) vaut pour cette branche seule, à recompter après fusion.
