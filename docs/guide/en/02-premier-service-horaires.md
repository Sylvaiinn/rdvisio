# First service and opening hours

Audience: administrator. **Offre** (Offer) menu.

## Create an agenda with its hours

A new instance has no agenda. An agenda is a person, a room or a piece of equipment. With no hours, no slot is offered.

1. Open **Offre › Agendas et horaires** (Offer › Agendas and hours), then **+ Nouvel agenda** (+ New agenda).
2. Enter the name and the type (Personne, Salle, Matériel: person, room, equipment).
3. Under "Horaires d'ouverture hebdomadaires" (weekly opening hours), set the ranges of each day. **+ plage** adds one. A new agenda starts with Monday 09:00-12:00 and 14:00-18:00.
4. Click **Enregistrer** (Save).

## Create a service

Two ways:

- **Offre › Services › Modèles métier › Appliquer ce modèle** (business templates, apply): a ready-made example (Conseil et coaching, Coiffure et beauté, Santé et bien-être, Formation et ateliers, Artisan et services à domicile, Association et salles). A confirmation lists what will be created. If no agenda exists, a template creates one ("Agenda principal" or the template's rooms).
- **+ Nouveau service**, then fill in the editor.

The editor has five collapsible sections:

| Section | Main content |
|---|---|
| Général | name, description, duration (30 min by default), buffers before and after, location, video call, colour, "Téléphone obligatoire", "Visible et réservable" |
| Horaires et places | seats, minimum notice (120 min by default), "Réservable jusqu'à (jours)" (60 by default), "Pas des créneaux", per-service rules (cancellation, reminders, lead time) |
| Paiement | price, currency, payment link: see page 09 |
| Prestataires | agendas involved: see pages 03 and 05 |
| Avancé | reminder text specific to the service, questions before the appointment |

![Service editor](../../img/service-editor.png)

Useful points:

- **Pas des créneaux** (slot step): interval between two start times. By default, the duration of the service.
- **Prix** (price): entered in the currency unit (35.00). It is displayed information: Rdvisio processes no payment.
- **Questions avant le rendez-vous**: types Texte court, Texte long or Liste, with a "Requise" (required) box.
- **Supprimer / archiver**: a service that has appointments is archived (no longer bookable, appointments kept). Otherwise it is deleted.

The public address of the service is `/book/<identifier>`, shown under its name in the list.

## Time zone, closures, leave

- **Système › Fonctionnement › Langue et heure** (System › Operation › Language and time): time zone (Europe/Paris by default). Hours are read in this zone. A change with upcoming appointments asks for confirmation.
- **Offre › Agendas et horaires**: "Indisponibilités (congés, absences)" with **+ Bloquer une période** (for one agenda or all), then "Fermetures et jours fériés" (public holidays of a country, yearly closures). Existing appointments are never deleted: they are listed.
