# External calendars (iCal)

Audience: administrator. Two directions, both read-only.

## Import the busy time of a calendar

Busy events from your Google Calendar, Outlook, Nextcloud or Apple Calendar block slots. The ICS subscription link is enough, no OAuth. CalDAV is not supported.

1. **Offre › Agendas et horaires**, "Calendriers externes (occupation)" card.
2. Tick **Activer l'import** (off by default).
3. **+ Ajouter**: enter a label and the address (`https://…` or `webcal://…`). Choose "Bloque" (blocks): one agenda or "Tous les agendas".
4. **Tester**, then **Enregistrer**.

The address is encrypted and hidden after saving. Settings:

- **Actualisation** (refresh): from 15 minutes to 24 hours (1 hour by default). **Actualiser** forces a sync.
- **Autoriser les URL privées (réseau local, HTTP)**: off by default.

Limits: window from −1 to +120 days, 5 MB, 5000 events. Cancelled events and events marked "free" are ignored. A sync error never blocks booking: the last cache keeps being used, with a "Cache périmé" warning if the last successful sync is older than 3 times the frequency.

## Publish your appointments

**Système › Fonctionnement › Flux d'agenda (iCalendar)**: **Générer l'adresse**, then subscribe your calendar to it. The feed holds the confirmed appointments of the coming months, without client names. **Régénérer l'adresse** invalidates the old one.

Each client can also add their own appointment to their calendar (`.ics` file, page 06).
