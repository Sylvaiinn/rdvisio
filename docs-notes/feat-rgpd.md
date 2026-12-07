# feat-rgpd — fonctions RGPD

Tout est **désactivé / neutre par défaut**. Code : `src/rgpd.js` ; migration 4 (`bookings.anonymized_at`).

## Réglages (table `settings`, page admin « Données personnelles »)
| clé | défaut | règle |
|---|---|---|
| `rgpd_purge_days` | 0 | 0 = jamais, sinon 30..3650 : purge des rendez-vous terminés (`done`, `noshow`, `confirmed` dont la fin est passée) ou annulés |
| `rgpd_anonymize` | false | anonymiser au lieu de supprimer |
| `rgpd_ip_days` | 0 | 0 = jamais, sinon 1..3650 : `bookings.ip` mis à NULL |
| `rgpd_waitlist_days` | 0 | 0 = jamais, sinon 1..3650 : suppression des entrées de liste d'attente |
| `rgpd_self_erase` | false | lien « Supprimer mes données » sur `/booking/:token` |

Âge : fin du rendez-vous (`end_ts`), ou date d'annulation (`cancelled_at`) pour les annulés ; création pour IP et liste d'attente.

## Anonymisation
Conserve `ref`, service, ressource, dates, statut, source. Efface nom (« Anonymisé »), e-mail, téléphone, notes, réponses, IP, motif d'annulation, lien visio ; `token_hash` est remplacé par un hachage aléatoire → les liens de gestion répondent 404 (annulation, déplacement, ICS aussi).

## Courriels liés
Purge/effacement suppriment aussi de `outbox` (file et archive) les messages contenant « Référence : <ref> » de la réservation ou adressés/mentionnant l'adresse (copies « notification » incluses). Pour la purge par âge, seuls les messages non en attente et antérieurs au seuil sont supprimés pour l'adresse. Quand une adresse n'a plus ni réservation ni attente : `audit.actor_label` (adresse des actions publiques) est vidé et les `webhook_deliveries` contenant l'adresse sont supprimées.

## Purge quotidienne
`app.rgpd.purge(now = Date.now())` : timer 24 h dans `app.js` + exécution au démarrage (`server.js`). Idempotente (anonymisées ignorées, rien à refaire). Si des lignes sont touchées : audit `rgpd.purge` avec seulement des compteurs (`bookings_deleted`, `bookings_anonymized`, `ip_cleared`, `waitlist_deleted`, `mails_deleted`, `audit_labels`, `webhooks_deleted`). Les IP de la table `audit` restent régies par `IP_RETENTION_DAYS` existant.

## Côté client
`GET /api/public/bookings/:token` renvoie `self_erase`. `POST /api/public/bookings/:token/erase {confirm:true}` : 403 si désactivé, 429 (5/h/IP), 409 si un rendez-vous confirmé à venir existe (« annulez-les d'abord »), sinon anonymise/supprime **toutes** les réservations, entrées d'attente et courriels liés à cette adresse. Audit sans IP ni e-mail.

## Admin (page `#privacy`, permission `config:write`)
- `GET /api/admin/rgpd/person?email=` : synthèse (compteurs + liste).
- `GET /api/admin/rgpd/export?email=` : JSON `rdv.rgpd-export/1` (réservations, attente, courriels, entrées d'audit). Audit `rgpd.exported` (compteurs).
- `POST /api/admin/rgpd/erase {email, confirm_email, mode?}` : **session owner uniquement** (jetons refusés), `confirm_email` doit égaler `email`; `mode` = `anonymize|delete` (défaut selon `rgpd_anonymize`); 409 si rendez-vous futur confirmé. Audit `rgpd.erased` : ids internes de réservations + compteurs, pas d'e-mail.
- Limites : 60 recherches / 20 exports / 10 effacements par 10 min et par utilisateur.
Pas d'outil MCP (non requis).

## Tests
`node --test test/rgpd.test.js` (Node ≥ 22.13 ; ici `/root/.hermes/tools/node-26.12.1-linux-x64/bin`). Dates simulées en base + paramètre `now` de `purge()`.
