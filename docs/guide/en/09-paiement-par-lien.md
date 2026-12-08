# Payment by link

Audience: administrator. Rdvisio processes no payment and ships no provider code: you paste the link from your provider (Stripe, Mollie, PayPal, bank transfer page). Off by default.

## Turn on

1. **Offre › Paiement** (Offer › Payment): tick "Activer le paiement par lien externe".
2. **Délai avant libération du créneau (minutes, 0 = jamais)**: 60 by default. After this delay, the unpaid booking is cancelled and its slot is offered to the waiting list.
3. Service editor, **Paiement** section: fill in **Lien de paiement** (HTTPS), **Acompte** (deposit; 0 = full price, informational) and **Instruction affichée au client**.

The booking stays "En attente de paiement" (awaiting payment) until you click **Marquer comme payé** (mark as paid) in the appointment card, or until a signed webhook does it.

## Link variables

| Variable | Value |
|---|---|
| `{ref}` | booking reference |
| `{email}` | client address, URL-encoded |
| `{amount_cents}` | amount in cents: the deposit if there is one, otherwise price × seats |

```
https://pay.example.org/checkout?client_reference_id={ref}&prefilled_email={email}&amount={amount_cents}
```

Any other brace stays as is.

## Confirmation webhook (optional)

In **Offre › Paiement**, click **Générer un secret**. It is shown only once. While no secret exists, the route answers 404. **Régénérer le secret** invalidates the old one; **Désactiver le webhook** stops automatic confirmation.

Your provider (or a script) calls:

```bash
SECRET=example-fake-webhook-secret
BODY='{"ref":"AB3CD4EF"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -sS -X POST https://rdv.example.org/api/public/payment/confirm \
  -H 'content-type: application/json' \
  -H "X-Payment-Timestamp: $TS" -H "X-Payment-Signature: $SIG" \
  --data-raw "$BODY"
```

The signature is the hex HMAC-SHA256 of `<timestamp>.<raw body>`. 5-minute tolerance; a signature is accepted only once.

## Late payment

If payment arrives after the booking was cancelled by expiry:

- the webhook answers `200` with `"late_payment": true`;
- the booking is **not** restored automatically;
- an email goes to the "Recevoir une copie de chaque réservation à" address (if set);
- in the appointment card, **Rétablir et marquer payé** (restore and mark as paid) restores the booking if the slot is still free. Otherwise the operation is refused: refund or offer another time.
