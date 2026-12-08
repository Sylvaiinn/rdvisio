# Notes fix-pub (pages publiques)

Corrigés : accessibilité B2, M1, M2, M4, M8, m1, m2, m3, m5, m6, m7, m8 (compte à rebours de paiement), m10, S2, S3 ; ergonomie m2, m3, m5, m7, m10, m18 (partiel), M5 (indication du créneau actuel + confirmation).
- B2 : grille ARIA (row/columnheader/gridcell), un seul arrêt Tab, flèches/Début/Fin/PgPréc/PgSuiv, choix du jour sur place (focus sur le titre de la liste), annonces polies. Jours fermés : cellules sans bouton.
- M1 : formulaire et message conservés, bouton « Choisir un autre créneau » (saisie rendue au créneau suivant).
- M4 : common.js calcule --on-brand (noir/blanc), --brand-ink, --brand-hover, --focus ; app.css les consomme en fin de fichier.
- m2 : un changement minimal hors périmètre, src/bookings.js ligne 56 (clé err.phone_invalid si numéro saisi mais trop court). Contrôle client : au moins 6 chiffres (le serveur compte 6 caractères).
- m3 : message reformulé ; le ticket n'est plus renouvelé après un 429 (sinon le nouvel essai échouait encore).
- m5 : « Paris, UTC+1 » à la place de l'identifiant IANA (réglage inchangé, case locale toujours décochée par défaut).
Non corrigés (raison) : ergonomie m4 (consigne : proposition) ; m18 : `?lang=` dans l'URL (changement de comportement), colonne orpheline des prestataires, descriptions libres non traduites ; m5 : la case « mon heure » reste décochée, la seconde heure du bouton n'a pas d'étiquette visuelle ; S4 (validation JS des champs, la validation native est conservée) ; a11y m8 compteur de description et m9 QR (admin) ; pw.js (admin, aucun défaut public) ; 3.2.2 : le sélecteur de langue agit toujours au changement, le focus lui est rendu.
Vérification manuelle (Chromium, FR et EN, 1200 et 380 px, clair et sombre, marque #f5c518) : Tab = 21 arrêts (dont 12 horaires) sur /book/consultation contre 38 (calendrier : 1 arrêt) ; flèches, Entrée, Espace, 409, liste d'attente, report, désinscription, arbre d'accessibilité (grid/row/gridcell, main, titres) contrôlés.
Limite : aucun lecteur d'écran réel.
