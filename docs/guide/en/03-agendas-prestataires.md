# Agendas and providers

Audience: administrator.

## Several agendas for one service

In the service editor, **Prestataires** (Providers) section, tick the agendas involved. None ticked means "all active agendas".

By default, one agenda is enough for an appointment. Rdvisio takes the first free one, starting with the smallest value of the agenda's **Priorité** field. On a tie, display order applies.

## Let the client choose a provider

Tick **Le client choisit son prestataire** (off by default). The client then sees:

- "Sans préférence" (no preference): the first free slot is assigned;
- then each active ticked agenda, with its photo and description.

The slots shown are those of the chosen provider. The provider appears in the confirmation, the management page, the emails, the `.ics` file and the waiting list. When the client moves an appointment, the provider is kept; if there is no free slot, the client is told and nothing changes without their agreement.

## Prepare the public card of an agenda

In **Offre › Agendas et horaires › Modifier** (Offer › Agendas and hours › Edit):

- **Nom** (name): it becomes public as soon as provider choice is on.
- **Description publique**: 280 characters at most.
- **Photo**: can be added after the first save.
- **Actif** (active): untick to remove the agenda without deleting it.

## Limits

- Provider choice is incompatible with **Exiger TOUS les agendas** (page 05): the box is then greyed out.
- Deleting an agenda is refused if upcoming appointments remain on it or if it is the last active one.
- Two services that share an agenda never overlap.
