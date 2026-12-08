# Notes v1.9 : interface d'administration (branche v19-ui)

Faits : n5, n7, n8, n9, n10, n12, n13, n14 (côté interface). Aucun non fait.
- n7 : Apparence = marque + vocabulaire. Paiement et Réglages de la liste d'attente rejoignent Offre ; Fonctionnement (langue, fuseau, rappels, anti-abus, état de l'instance, flux iCal) ouvre Système. Modèles métier déplacés dans Services (le démarrage rapide y renvoie). Renvois et README mis à jour. Ids de pages ajoutés : payment, waitcfg, ops.
- n8 : sections Général / Horaires et places / Paiement / Prestataires / Avancé, état gardé en sessionStorage, prix et acompte en euros (envoyés en centimes), pied de fenêtre collant, validation HTML avant envoi.
- n9 : GET /api/admin/bookings accepte q, limit, offset ; X-Total-Count toujours présent ; status accepte « active » et des listes séparées par des virgules (bookings.js : filters/list/count).
- n10, n12 : le 409 déclenche une boîte de confirmation puis renvoi avec confirm:true (fuseau : champ count ; modèle : liste items).
- n13 : carte « Réglages des intégrations » (page Intégrations) ; contrat tolérant, sections et champs déduits de la réponse, secrets vides non envoyés, 404 = « Non disponible ».
- n14 : liste Pas des créneaux écrit slot_step ET step_min (même valeur, 0 si défaut) pour rester valable avant fusion.
- n5 : bandeau et bouton « Rétablir et marquer payé » si late_payment (POST restore-paid).

Hors périmètre touché : README (2 lignes), test/admin-menu.test.js et test/fix-adm.test.js (ids de pages, titre Apparence).
Points douteux : le contrat réel de /api/admin/integrations n'existe pas encore (testé avec une réponse simulée) ; sans le 409 serveur, l'application d'un modèle n'a plus de confirmation préalable.
