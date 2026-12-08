# Short messages (SMS) by webhook

Audience: administrator. Rdvisio bundles no SMS provider: it sends a JSON `POST` to **your** gateway (modem, ntfy, Gotify, home-made script).

## Turn on

Open **Communication › Messages courts (SMS)**:

1. Tick "Activer les messages courts" (off by default).
2. Enter the webhook URL. HTTPS is required. Private addresses, credentials in the URL and redirects are refused (`ALLOW_PRIVATE_WEBHOOKS=true` only allows private addresses).
3. Signing secret (optional, 8 to 200 characters): encrypted, never shown again.
4. Edit the templates per type (confirmation, reminder, cancellation, move) and per language, 320 characters at most.
5. **Envoyer un test** to a number in international format.

The client sees an optional checkbox under the phone field only if the option is on. With no ticked box and no valid international number (`+33600000000` or `0033…`), nothing is sent.

## Format received by the gateway

```
POST https://gateway.example.org/rdv
Content-Type: application/json
```

```json
{ "to": "+33600000000", "text": "Clinic: appointment confirmed on …", "lang": "en", "event": "confirmation", "booking_ref": "AB3CD4EF" }
```

`event` is `confirmation`, `reminder`, `cancellation`, `moved` or `test`. A `2xx` answer means success. Otherwise, 5 attempts in total, spaced n² × 30 s apart, then give up.

Headers: `x-rdv-event: sms`, `x-rdv-timestamp` (seconds) and, if a secret is set, `x-rdv-signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`.

## Simulate a signed call

```bash
SECRET=example-fake-secret
BODY='{"to":"+33600000000","text":"Test","lang":"en","event":"test","booking_ref":"TEST"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -sS -X POST https://gateway.example.org/rdv \
  -H 'content-type: application/json' -H "x-rdv-timestamp: $TS" \
  -H "x-rdv-signature: sha256=$SIG" --data-raw "$BODY"
```

On the gateway side: recompute the signature over the raw body, compare in constant time, reject a timestamp more than 5 minutes away.

## Personal data

The send log (visible in the page) keeps neither number nor text. Anonymising or deleting a client removes their number and queued sends.
