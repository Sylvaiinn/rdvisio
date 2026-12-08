# Courriels et rappels

Public : administrateur. Menu **Communication**.

## Configurer l'envoi

Ouvrez **Communication › Courriels (SMTP)**. Cliquez sur un fournisseur pour préremplir : Gmail / Google Workspace, Resend, Brevo, OVH / MX Plan, Autre serveur. Puis :

| Champ | Remarque |
|---|---|
| Serveur, Port | 465 = TLS direct, 587 = STARTTLS |
| Sécurité | TLS direct (465), STARTTLS (587), Aucune (réseau de confiance) |
| Identifiant, Mot de passe | le mot de passe est chiffré en base et jamais réaffiché |
| Expéditeur | `Cabinet <rdv@example.org>` ; avec Gmail, l'adresse du compte |

Gmail demande un mot de passe d'application (compte Google › Sécurité › Validation en 2 étapes).

Cliquez sur **Enregistrer**, puis testez dans la carte « Tester » (**Tester** envoie un message à l'adresse saisie). La carte « File d'envoi » montre les derniers messages et leur statut.

Alternative : les variables `SMTP_URL` et `SMTP_FROM` dans `.env`. Si la page contient aussi une configuration, la page prend le pas. **Retirer** la supprime et la variable reprend la main.

Sans SMTP, les messages restent en file avec le statut `skipped`. À l'enregistrement du serveur, ceux des 3 derniers jours repartent.

## Ce qui est envoyé

Confirmation (avec `.ics`), annulation, déplacement, rappels, avis de fermeture, messages de liste d'attente. Une copie de chaque réservation peut être envoyée au professionnel : **Système › Fonctionnement › Rappels et annulation › Recevoir une copie de chaque réservation à**.

## Rappels

Dans **Système › Fonctionnement › Rappels et annulation** :

- **Rappels (heures avant, séparées par des virgules)** : `24, 2` par défaut (la veille et 2 h avant). Jusqu'à 4 valeurs, de 1 à 720.
- **Annulation libre jusqu'à (h avant, 0 = toujours)** : 0 par défaut.

Chaque service peut avoir ses propres valeurs : éditeur du service, section « Horaires et places ». Vide = réglage global. Un rappel n'est pas envoyé juste après une réservation tardive ou un déplacement.

## Personnaliser les textes

**Communication › Modèles de courriels** : style (Sobre, Moderne (bandeau de couleur), Minimal), puis objet et corps par type de message et par langue, aperçu en direct, **M'envoyer un test**, **Réinitialiser par défaut**.

Le corps est du texte simple. Insérez des variables entre doubles accolades : `{{client_name}}`, `{{service}}`, `{{date}}`, `{{time}}`, `{{ref}}`, `{{manage_url}}`, `{{cancel_url}}`, `{{move_url}}`, `{{calendar_url}}`. Une variable inconnue est refusée à l'enregistrement. Le logo et la couleur viennent d'Apparence.
