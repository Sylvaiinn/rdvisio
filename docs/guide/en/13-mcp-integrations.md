# MCP and integrations (webhooks, SIEM)

Audience: administrator. **Système › Intégrations** (System › Integrations) menu.

## MCP server

An MCP-compatible assistant can read and manage appointments. The endpoint is `POST https://rdv.example.org/mcp` (JSON-RPC 2.0, stateless) with an API token (page 12) in `Authorization: Bearer`.

```json
{ "mcpServers": { "rdv": { "url": "https://rdv.example.org/mcp", "headers": { "Authorization": "Bearer rdv_example-fake-token" } } } }
```

| Scope | Tools |
|---|---|
| `read` | `list_services`, `list_resources`, `find_slots`, `list_bookings`, `get_booking`, `stats` |
| `write` | `create_booking`, `move_booking`, `cancel_booking`, `set_booking_status`, `block_period` |

No email is sent to clients unless the call passes `notify: true`. Every write is traced in the audit log with the mention "jeton" (token). MCP is on by default (`MCP_ENABLED`) but always requires a token.

## Outgoing webhooks

Off by default. Turn them on in the **Réglages des intégrations** card (section "Webhooks sortants") or with `WEBHOOKS_ENABLED=true`. Then, **Webhooks › + Ajouter** card: enter the HTTPS URL. The signing secret is shown only once. **Tester** queues a test event.

Appointment events: `booking.created`, `booking.cancelled`, `booking.moved`, `booking.status`. The server also emits `booking.paid` and `waitlist.joined`, `waitlist.offered`, `waitlist.expired`, `waitlist.converted`.

Headers: `x-rdv-event`, `x-rdv-timestamp` (seconds), `x-rdv-signature: sha256=<HMAC-SHA256 of "<timestamp>.<body>" with the webhook secret>`. A failure is retried after 30 s, 2 min, 4.5 min and 8 min, then dropped.

Private addresses (local network) are refused, unless `ALLOW_PRIVATE_WEBHOOKS=true` (or the "Autoriser les adresses privées" box).

## SIEM export

Each audit log event can be sent as JSON, signed the same way, to a URL: set `siem.url` and `siem.secret` in **Réglages des intégrations** (section "Envoi SIEM"), or `SIEM_URL` and `SIEM_SECRET`. Always set the secret: without it, the signature is worthless.

## Audit log

**Données et sécurité › Journal d'audit** (Data and security › Audit log): filter by action (prefix) or actor, export as **CSV** or **JSON**. `AUDIT_STDOUT=true` also copies the events to standard output. Retention: `AUDIT_RETENTION_DAYS` (365 days by default), IP addresses: `IP_RETENTION_DAYS` (90).

## Setting priority

A defined environment variable wins over the interface setting (`MCP_ENABLED`, `WEBHOOKS_ENABLED`, `ALLOW_PRIVATE_WEBHOOKS`, `SIEM_URL`). Secrets are never read back: leaving the field empty does not change it.
