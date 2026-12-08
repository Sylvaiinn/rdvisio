# Rôles et jetons d'API

Public : administrateur.

## Rôles

Gérés dans **Accès et équipe › Équipe**.

| Rôle | Droits |
|---|---|
| Propriétaire | tout, plus : bouton de mise à jour, effacement RGPD, création d'autres propriétaires |
| Administrateur | tout, sauf les actions réservées au propriétaire |
| Équipe | menu **Activité** (Tableau de bord, Agenda, Rendez-vous, Liste d'attente) et **Mon compte** ; pas d'export CSV des clients ni d'indisponibilités globales |

## Jetons d'API

Un jeton donne accès à l'API REST (`/api/admin/…`) et au serveur MCP (page 13).

1. **Système › Intégrations › Jetons d'API › + Créer un jeton**.
2. Nom, portées, services éventuels, expiration en jours (vide = jamais).
3. **Créer**, puis copiez le jeton : il n'est affiché qu'une fois. Il commence par `rdv_`.

| Portée | Donne accès à |
|---|---|
| `read` | lecture des rendez-vous et de la configuration |
| `write` | création, déplacement, annulation de rendez-vous |
| `admin` | configuration et journal d'audit (réservé aux propriétaires et administrateurs) |

Un jeton limité à des services reste confiné à ces services et ne peut pas porter `admin`. Les jetons sont stockés hachés. Créer des jetons ou des utilisateurs n'est possible qu'en session web. **Révoquer** coupe l'accès immédiatement.

## Exemples

```bash
curl -s https://rdv.example.org/api/admin/services \
  -H "Authorization: Bearer rdv_exemple-jeton-factice"
curl -s "https://rdv.example.org/api/admin/bookings" \
  -H "Authorization: Bearer rdv_exemple-jeton-factice"
```

Routes principales : `GET/POST /api/admin/bookings`, `PATCH /api/admin/bookings/:id` (déplacer, statut, notes), `POST /api/admin/bookings/:id/cancel`, `GET /api/admin/services`, `GET /api/admin/slots`, `GET /api/admin/stats`, `GET /api/admin/audit`. Les dates sont en millisecondes Unix (UTC).
