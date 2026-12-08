# Roles and API tokens

Audience: administrator.

## Roles

Managed in **Accès et équipe › Équipe**.

| Role | Rights |
|---|---|
| Propriétaire (owner) | everything, plus: update button, GDPR erasure, creating other owners |
| Administrateur | everything, except actions reserved to the owner |
| Équipe (staff) | **Activité** menu (Tableau de bord, Agenda, Rendez-vous, Liste d'attente) and **Mon compte**; no client CSV export and no global unavailability |

## API tokens

A token gives access to the REST API (`/api/admin/…`) and to the MCP server (page 13).

1. **Système › Intégrations › Jetons d'API › + Créer un jeton** (System › Integrations › API tokens › + Create a token).
2. Name, scopes, optional services, expiry in days (empty = never).
3. **Créer**, then copy the token: it is shown only once. It starts with `rdv_`.

| Scope | Grants access to |
|---|---|
| `read` | reading appointments and configuration |
| `write` | creating, moving, cancelling appointments |
| `admin` | configuration and audit log (reserved to owners and administrators) |

A token limited to some services stays confined to them and cannot carry `admin`. Tokens are stored hashed. Creating tokens or users is possible only in a web session. **Révoquer** cuts access immediately.

## Examples

```bash
curl -s https://rdv.example.org/api/admin/services \
  -H "Authorization: Bearer rdv_example-fake-token"
curl -s "https://rdv.example.org/api/admin/bookings" \
  -H "Authorization: Bearer rdv_example-fake-token"
```

Main routes: `GET/POST /api/admin/bookings`, `PATCH /api/admin/bookings/:id` (move, status, notes), `POST /api/admin/bookings/:id/cancel`, `GET /api/admin/services`, `GET /api/admin/slots`, `GET /api/admin/stats`, `GET /api/admin/audit`. Dates are Unix milliseconds (UTC).
