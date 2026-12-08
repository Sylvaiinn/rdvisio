# Multiple seats and waiting list

Audience: administrator.

## Group sessions with several seats

In the service editor, **Horaires et places** (Hours and seats) section:

| Field | Effect |
|---|---|
| Places par créneau (seats per slot) | 1 by default. More than 1: group session, a slot accepts several bookings up to this total. |
| Places max par réservation (max seats per booking) | 1 by default. More than 1: the client chooses the number of seats ("Nombre de places"). The total price is the price multiplied by the seats. |

A slot becomes "complet" (full) when all its seats are taken. Taken slots are no longer shown to the client.

## Waiting list

It is on by default. Settings: **Offre › Réglages de la liste d'attente** (Offer › Waiting list settings).

- **Liste d'attente proposée aux clients quand un créneau est complet**: master switch.
- **Attribution d'une place libérée** (how a freed seat is assigned):
  - "Tous les inscrits sont prévenus (le premier qui réserve l'obtient)" (everyone is notified, first to book gets it; default);
  - "Premier inscrit d'abord (place retenue pour lui)" (first in line; the seat is held for them, then offered to the next one after the delay).
- **Durée de maintien (heures)**: 24 by default, from 1 to 720. "First in line" mode only.

Client side: the waiting list appears only when **the whole day** is full. The client gives a name and email and the number of seats. They receive a sign-up email, then another when a seat frees up. Every email contains a link to leave the list.

Staff side: **Activité › Liste d'attente** (Activity › Waiting list) lists the sign-ups. Past sign-ups are closed automatically.

A cancelled booking, or a payment not received in time (page 09), frees the slot and notifies the waiting list.
