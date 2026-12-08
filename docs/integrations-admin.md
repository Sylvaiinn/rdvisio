# Intégrations réglables depuis l'administration

`GET` / `PUT /api/admin/integrations` (session web, droit de configuration). Équivalents des variables d'environnement ; **la variable d'environnement, si elle est définie, garde la priorité** (`source: "env"` dans la réponse).

| Réglage | Variable | Défaut |
|---|---|---|
| `mcp.enabled` | `MCP_ENABLED` | vrai (comportement historique ; le MCP exige un jeton d'API) |
| `webhooks.enabled` | `WEBHOOKS_ENABLED` | faux |
| `webhooks.allow_private` | `ALLOW_PRIVATE_WEBHOOKS` | faux |
| `siem.url` + `siem.secret` | `SIEM_URL` + `SIEM_SECRET` | vide (désactivé) |

Le secret SIEM est chiffré comme les autres secrets et jamais relu (`secret_set` seulement) ; `secret` vide = inchangé, `clear_secret: true` l'efface. Chaque modification est auditée (`integrations.updated` : liste des clés, jamais de valeur). Ces réglages sont refusés par `PUT /api/admin/settings`.
