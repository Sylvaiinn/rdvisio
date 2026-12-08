# Emails and reminders

Audience: administrator. **Communication** menu.

## Set up sending

Open **Communication › Courriels (SMTP)** (Communication › Emails). Click a provider to prefill: Gmail / Google Workspace, Resend, Brevo, OVH / MX Plan, Autre serveur (other server). Then:

| Field | Note |
|---|---|
| Serveur, Port | 465 = direct TLS, 587 = STARTTLS |
| Sécurité | TLS direct (465), STARTTLS (587), Aucune (trusted network) |
| Identifiant, Mot de passe | the password is encrypted in the database and never shown again |
| Expéditeur (sender) | `Clinic <rdv@example.org>`; with Gmail, the account address |

Gmail needs an app password (Google account › Security › 2-step verification).

Click **Enregistrer**, then test in the "Tester" card (**Tester** sends a message to the address entered). The "File d'envoi" (queue) card shows the latest messages and their status.

Alternative: the `SMTP_URL` and `SMTP_FROM` variables in `.env`. If the page also holds a configuration, the page wins. **Retirer** (remove) deletes it and the variable takes over again.

Without SMTP, messages stay queued with the status `skipped`. When the server is saved, those of the last 3 days are sent.

## What is sent

Confirmation (with `.ics`), cancellation, move, reminders, closure notices, waiting list messages. A copy of each booking can be sent to the professional: **Système › Fonctionnement › Rappels et annulation › Recevoir une copie de chaque réservation à**.

## Reminders

In **Système › Fonctionnement › Rappels et annulation**:

- **Rappels (heures avant, séparées par des virgules)**: `24, 2` by default (the day before and 2 h before). Up to 4 values, from 1 to 720.
- **Annulation libre jusqu'à (h avant, 0 = toujours)**: 0 by default.

Each service can have its own values: service editor, "Horaires et places" section. Empty = global setting. No reminder is sent right after a late booking or a move.

## Customise the texts

**Communication › Modèles de courriels** (email templates): style (Sobre, Moderne (bandeau de couleur), Minimal), then subject and body per message type and per language, live preview, **M'envoyer un test**, **Réinitialiser par défaut**.

The body is plain text. Insert variables between double braces: `{{client_name}}`, `{{service}}`, `{{date}}`, `{{time}}`, `{{ref}}`, `{{manage_url}}`, `{{cancel_url}}`, `{{move_url}}`, `{{calendar_url}}`. An unknown variable is refused on save. Logo and colour come from Apparence.
