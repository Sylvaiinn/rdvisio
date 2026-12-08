# Paiement par lien externe

Public : administrateur. Rdvisio ne traite aucun paiement et ne contient aucun code de fournisseur : vous collez le lien de votre prestataire (Stripe, Mollie, PayPal, page de virement). Désactivé par défaut.

## Activer

1. **Offre › Paiement** : cochez « Activer le paiement par lien externe ».
2. **Délai avant libération du créneau (minutes, 0 = jamais)** : 60 par défaut. Passé ce délai, la réservation non payée est annulée et son créneau est proposé à la liste d'attente.
3. Éditeur du service, section **Paiement** : renseignez **Lien de paiement** (HTTPS), **Acompte** (0 = prix complet, informatif) et **Instruction affichée au client**.

La réservation reste « En attente de paiement » jusqu'à ce que vous cliquiez sur **Marquer comme payé** dans la fiche du rendez-vous, ou qu'un webhook signé le fasse.

## Variables du lien

| Variable | Valeur |
|---|---|
| `{ref}` | référence de la réservation |
| `{email}` | adresse du client, encodée pour une URL |
| `{amount_cents}` | montant en centimes : l'acompte s'il existe, sinon prix × places |

```
https://pay.example.org/checkout?client_reference_id={ref}&prefilled_email={email}&amount={amount_cents}
```

Toute autre accolade reste telle quelle.

## Webhook de confirmation (facultatif)

Dans **Offre › Paiement**, cliquez sur **Générer un secret**. Il n'est affiché qu'une fois. Tant qu'aucun secret n'existe, la route répond 404. **Régénérer le secret** invalide l'ancien ; **Désactiver le webhook** coupe la confirmation automatique.

Votre prestataire (ou un automate) appelle :

```bash
SECRET=exemple-secret-webhook-factice
BODY='{"ref":"AB3CD4EF"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -sS -X POST https://rdv.example.org/api/public/payment/confirm \
  -H 'content-type: application/json' \
  -H "X-Payment-Timestamp: $TS" -H "X-Payment-Signature: $SIG" \
  --data-raw "$BODY"
```

La signature est le HMAC-SHA256 hexadécimal de `<timestamp>.<corps brut>`. Tolérance de 5 minutes ; une signature n'est acceptée qu'une fois.

## Paiement tardif

Si le paiement arrive après l'annulation par expiration :

- le webhook répond `200` avec `"late_payment": true` ;
- la réservation n'est **pas** rétablie d'office ;
- un courriel part vers l'adresse « Recevoir une copie de chaque réservation à » (si elle est renseignée) ;
- dans la fiche du rendez-vous, **Rétablir et marquer payé** rétablit la réservation si le créneau est encore libre. Sinon, l'opération est refusée : remboursez ou proposez une autre heure.
