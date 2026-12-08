# Notes fix-adm (administration, front)

Corrigés : B1 (field() for/id/aria-describedby ; plages, questions, secret SMS, groupes), B3 + ergo M1 (erreur de connexion
en role=alert, e-mail conservé, focus ; 401 = session expirée seulement si connecté), M3 (zone logo non interactive),
M4 partie admin (avertissement de contraste, réglage inchangé), M5 (agenda : noms complets, aria-current), M6 (noms
uniques, captions, scope), M7 (aria-labelledby, Fermer nommé), m1 m2 m4 m6 m8 (compteurs), S1, M2 admin (main + lien d'évitement).
Ergo : M2 (messages dans la modale), M3 (déconnexion mobile), M4 (menu mobile replié par groupes, tableaux en cartes < 600 px),
m1/m23 (fermeture au changement d'adresse), m8 partiel (colonne Agenda, tri par date), m13 (« Apparence », dont am.layout_hint
FR/EN), m15 (confirmBox, 15 confirm() remplacés), m22 (« Tous les actifs »), fonctionnel m1 (noms longs), ligne « Dernière sauvegarde ».

Non faits : M6/M7 ergo, m14, pagination m8 (propositions) ; repli des filtres mobile ; aria-label du QR (qr.js hors périmètre) ;
bouton Afficher/Masquer du mot de passe ; poll À propos toutes les 3 s.

À vérifier à la fusion :
- Sauvegarde : lit last_backup / last_backup_at / backup.last (ms, s ou ISO) dans GET /api/admin/update ; aligner sur le serveur.
- « Tous les actifs » = confirmés + en attente de paiement, filtré côté client ; l'export CSV n'a pas de filtre de statut.
- Contraste : teste le texte clair/sombre calculé ET le lien (82 % marque + noir) sur blanc (CSS 1.7.0) ; réaligner si --on-brand arrive.
- Hors périmètre : src/locales/{fr,en}.json (am.layout_hint). Vérifié bureau + 380 px (arbre d'accessibilité, clavier réel).
