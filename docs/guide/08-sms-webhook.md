# Messages courts (SMS) par webhook

Public : administrateur. Rdvisio n'embarque aucun fournisseur de SMS : il envoie un `POST` JSON vers **votre** passerelle (modem, ntfy, Gotify, script maison).

## Activer

Ouvrez **Communication › Messages courts (SMS)** :

1. Cochez « Activer les messages courts » (désactivé par défaut).
2. Saisissez l'URL du webhook. HTTPS est obligatoire. Les adresses privées, les identifiants dans l'URL et les redirections sont refusés (`ALLOW_PRIVATE_WEBHOOKS=true` autorise seulement les adresses privées).
3. Secret de signature (facultatif, 8 à 200 caractères) : chiffré, jamais réaffiché.
4. Éditez les modèles par type (confirmation, rappel, annulation, déplacement) et par langue, 320 caractères au plus.
5. **Envoyer un test** vers un numéro au format international.

Le client voit une case facultative sous le champ téléphone seulement si l'option est active. Sans case cochée et sans numéro international valide (`+33600000000` ou `0033…`), rien n'est envoyé.

## Format reçu par la passerelle

```
POST https://passerelle.example.org/rdv
Content-Type: application/json
```

```json
{ "to": "+33600000000", "text": "Cabinet : rendez-vous confirmé le …", "lang": "fr", "event": "confirmation", "booking_ref": "AB3CD4EF" }
```

`event` vaut `confirmation`, `reminder`, `cancellation`, `moved` ou `test`. Une réponse `2xx` vaut succès. Sinon, 5 essais au total, espacés de n² × 30 s, puis abandon.

En-têtes : `x-rdv-event: sms`, `x-rdv-timestamp` (secondes) et, si un secret est défini, `x-rdv-signature: sha256=<HMAC-SHA256 hexadécimal de "<timestamp>.<corps brut>">`.

## Simuler un appel signé

```bash
SECRET=exemple-secret-factice
BODY='{"to":"+33600000000","text":"Test","lang":"fr","event":"test","booking_ref":"TEST"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -sS -X POST https://passerelle.example.org/rdv \
  -H 'content-type: application/json' -H "x-rdv-timestamp: $TS" \
  -H "x-rdv-signature: sha256=$SIG" --data-raw "$BODY"
```

Côté passerelle : recalculez la signature sur le corps brut, comparez en temps constant, refusez un horodatage éloigné de plus de 5 minutes.

## Données personnelles

Le journal d'envoi (visible dans la page) ne garde ni numéro ni texte. Une anonymisation ou une suppression d'un client retire son numéro et ses envois en file.
