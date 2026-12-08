# Book, manage and cancel (client side)

Audience: client. No account to create.

## Book

1. Open the booking page (`/book`). If there is only one service, it opens directly.
2. Choose a service. The path has three steps: choose a service, choose a time, enter your details.
3. Pick a coloured day in the calendar, then a time. Times are shown in the business's time zone. Tick "Afficher aussi à mon heure locale" (also show my local time) to see yours.
4. If the service offers it, choose your provider, or "Sans préférence".
5. Fill in "Nom et prénom", "E-mail", "Téléphone" (required only if the service demands it), any questions and "Un message ?".
6. Click **Confirmer le rendez-vous**.

![Booking calendar](../../img/booking-calendar.png)

If the day is full, a form offers to join the waiting list (page 04).

## Confirmation

The page shows "Rendez-vous confirmé", a reference, the video call link if any, and:

- **Modifier ou annuler**: the management link. Keep it: it replaces an account. It is also in the confirmation email.
- **Ajouter à mon agenda**: downloads an `.ics` file.

The page also says whether the confirmation email has been sent. If it could not be sent, or if the site sends no email, copy the management link shown.

For a service with a payment link, the title says "paiement à effectuer" (payment due): the appointment is confirmed only once payment is received (page 09).

## Manage

The `/booking/<secret code>` link lets the client:

- **Déplacer** (move): pick another slot, then **Confirmer le déplacement**. The original provider is kept.
- **Annuler** (cancel): then **Confirmer l'annulation ?**.
- **Ajouter à mon agenda**: `.ics` file. A move or a cancellation updates the client's calendar.

Moving and cancelling are refused inside the delay set by the business ("Modification impossible moins de N h avant le rendez-vous. Contactez-nous directement."), and for a past appointment.

![Appointment management page](../../img/manage-booking.png)

## Delete one's data

If the business turns it on, the "Supprimer mes données" link sends a confirmation email to the booking address. Deletion happens only after a click on the link received.

## Anti-abuse limits

By default: 6 bookings per hour per IP address, 3 upcoming appointments per email address. The business can change them (Système › Fonctionnement).
