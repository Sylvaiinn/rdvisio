# Messages courts (« SMS ») par webhook sortant générique

Rdvisio n'embarque aucun fournisseur. À chaque événement (confirmation, rappel, annulation, déplacement), il envoie un
`POST` JSON vers **votre** passerelle : un modem/une passerelle SMS auto-hébergée, ntfy, Gotify, un pont Signal, un script maison…

## Activer
Communication › **Messages courts (SMS)** :
1. cocher « Activer les messages courts » (réglage `sms_enabled`, désactivé par défaut) ;
2. saisir l'URL du webhook (**https obligatoire**, mêmes protections SSRF que les webhooks : adresses privées/locales,
   identifiants dans l'URL et redirections refusés ; `ALLOW_PRIVATE_WEBHOOKS=true` lève seulement l'interdiction des adresses privées) ;
3. secret de signature facultatif (8 à 200 caractères) : chiffré en base, jamais renvoyé par l'API, l'écran affiche seulement « défini » ;
4. éditer les modèles par type et par langue (320 caractères au plus, mêmes `{{jetons}}` que les courriels, valeurs jamais évaluées) ;
5. « Envoyer un test » vers un numéro saisi.

Le client voit une case **facultative** sous le champ téléphone seulement si l'option est active. Rien n'est envoyé sans
case cochée (`bookings.sms_consent`) **et** numéro exploitable : format international `+33612345678` ou `0033…`
(espaces, points, tirets, parenthèses tolérés). Un numéro national sans indicatif est refusé avec un message clair si la case est cochée.

## Format (fixe)
`POST <url>` — `Content-Type: application/json`

```json
{ "to": "+33612345678", "text": "Cabinet : rendez-vous confirmé le …", "lang": "fr", "event": "confirmation", "booking_ref": "AB3CD4EF" }
```

`event` : `confirmation`, `reminder`, `cancellation`, `moved` ou `test`. `2xx` = succès ; sinon 5 essais espacés de n² × 30 s, puis abandon.

En-têtes : `x-rdv-event: sms`, `x-rdv-timestamp: <secondes>` et, si un secret est défini,
`x-rdv-signature: sha256=<HMAC-SHA256 hex de "<timestamp>.<corps brut>" avec le secret>` (même schéma que les webhooks).

## Exemple de passerelle générique (recevoir et vérifier)
```sh
# simuler un appel signé vers votre passerelle
BODY='{"to":"+33612345678","text":"Test","lang":"fr","event":"test","booking_ref":"TEST"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -sS -X POST https://passerelle.exemple.org/rdv \
  -H 'content-type: application/json' -H "x-rdv-timestamp: $TS" -H "x-rdv-signature: sha256=$SIG" \
  --data-raw "$BODY"
```
Côté passerelle : recalculer la signature sur le corps **brut**, comparer en temps constant, rejeter si `|now − timestamp| > 5 min`,
puis relayer `text` vers `to` avec l'outil de votre choix. Exemple de relais vers un serveur de notifications HTTP quelconque :
`curl -d "$TEXT" https://notif.exemple.org/rdv-alertes` (le champ `to` peut servir de sujet/destinataire).

## Données personnelles
* Journal (`sms_queue`, visible dans l'admin) : référence, événement, état, essais, code HTTP. **Ni numéro ni texte.**
  Tant qu'un envoi est en attente, la charge utile est chiffrée ; elle est effacée dès qu'il est terminé. Lignes purgées après 14 jours.
* Journal d'audit : `sms.config` (origine de l'URL, état du secret), `sms.template`, `sms.enabled`, `sms.test` (résultat seul).
* RGPD : l'anonymisation (manuelle, automatique ou « supprimer mes données ») remet `sms_consent` à 0, vide le téléphone et retire
  les envois en file ; la suppression retire aussi la file par référence.
