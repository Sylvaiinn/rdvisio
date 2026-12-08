# Paiement par lien externe : variables et paiement tardif

## Variables du lien de paiement (par service)
Le lien de paiement d'un service peut contenir trois variables entre accolades, remplacées pour chaque réservation :

| Variable | Valeur |
|---|---|
| `{ref}` | référence de la réservation (celle que le webhook renvoie dans `ref`) |
| `{email}` | adresse du client, encodée pour une URL (`+` devient `%2B`) |
| `{amount_cents}` | montant demandé en centimes (acompte s'il existe, sinon prix x places) |

Exemple : `https://pay.example.org/checkout?client_reference_id={ref}&prefilled_email={email}&amount={amount_cents}`.
Toute autre accolade reste telle quelle ; le lien reste en HTTPS. Le webhook entrant (`POST /api/public/payment/confirm`, corps `{"ref":"..."}`, signé HMAC-SHA256) retrouve la réservation par cette référence.

## Paiement reçu après expiration de la retenue
Si le webhook signe un paiement pour une réservation annulée par l'expiration du délai :
- réponse `200` avec `late_payment: true` (le prestataire n'insiste pas) ; la réservation n'est PAS rétablie d'office ;
- la réservation porte `late_payment: true` dans l'API d'administration ;
- audit `payment.late`, et courriel vers l'adresse de notification (réglage `notify_email`) ;
- `POST /api/admin/bookings/ID/restore-paid` rétablit la réservation (confirmée et payée) si le créneau est libre ; sinon `409` avec une explication (rembourser ou proposer une autre heure). Audit `booking.restored_paid`.
