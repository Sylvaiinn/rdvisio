# MCP et intégrations (webhooks, SIEM)

Public : administrateur. Menu **Système › Intégrations**.

## Serveur MCP

Un assistant compatible MCP peut consulter et gérer les rendez-vous. Le point d'accès est `POST https://rdv.example.org/mcp` (JSON-RPC 2.0, sans état) avec un jeton d'API (page 12) en `Authorization: Bearer`.

```json
{ "mcpServers": { "rdv": { "url": "https://rdv.example.org/mcp", "headers": { "Authorization": "Bearer rdv_exemple-jeton-factice" } } } }
```

| Portée | Outils |
|---|---|
| `read` | `list_services`, `list_resources`, `find_slots`, `list_bookings`, `get_booking`, `stats` |
| `write` | `create_booking`, `move_booking`, `cancel_booking`, `set_booking_status`, `block_period` |

Aucun courriel n'est envoyé aux clients sauf si l'appel passe `notify: true`. Chaque écriture est tracée dans le journal d'audit avec la mention « jeton ». Le MCP est actif par défaut (`MCP_ENABLED`) mais exige toujours un jeton.

## Webhooks sortants

Désactivés par défaut. Activez-les dans la carte **Réglages des intégrations** (section « Webhooks sortants ») ou avec `WEBHOOKS_ENABLED=true`. Puis, carte **Webhooks › + Ajouter** : saisissez l'URL HTTPS. Le secret de signature n'est affiché qu'une fois. **Tester** met un événement de test en file.

Événements d'un rendez-vous : `booking.created`, `booking.cancelled`, `booking.moved`, `booking.status`. Le serveur émet aussi `booking.paid` et `waitlist.joined`, `waitlist.offered`, `waitlist.expired`, `waitlist.converted`.

En-têtes : `x-rdv-event`, `x-rdv-timestamp` (secondes), `x-rdv-signature: sha256=<HMAC-SHA256 de "<timestamp>.<corps>" avec le secret du webhook>`. Un échec est retenté après 30 s, 2 min, 4,5 min et 8 min, puis abandonné.

Les adresses privées (réseau local) sont refusées, sauf `ALLOW_PRIVATE_WEBHOOKS=true` (ou la case « Autoriser les adresses privées »).

## Envoi SIEM

Chaque événement du journal d'audit peut être envoyé en JSON, signé de la même façon, vers une URL : réglez `siem.url` et `siem.secret` dans **Réglages des intégrations** (section « Envoi SIEM »), ou `SIEM_URL` et `SIEM_SECRET`. Définissez toujours le secret : sans lui, la signature n'a aucune valeur.

## Journal d'audit

**Données et sécurité › Journal d'audit** : filtre par action (préfixe) ou acteur, export **CSV** ou **JSON**. `AUDIT_STDOUT=true` copie aussi les événements sur la sortie standard. Conservation : `AUDIT_RETENTION_DAYS` (365 jours par défaut), adresses IP : `IP_RETENTION_DAYS` (90).

## Priorité des réglages

Une variable d'environnement définie l'emporte sur le réglage de l'interface (`MCP_ENABLED`, `WEBHOOKS_ENABLED`, `ALLOW_PRIVATE_WEBHOOKS`, `SIEM_URL`). Les secrets ne sont jamais relus : laisser le champ vide ne le change pas.
