# Customise the look

Audience: administrator. **Apparence** (Appearance) menu. Click **Enregistrer** at the bottom of the page.

## "Marque" (brand) card

| Field | Effect |
|---|---|
| Nom affiché | by default the value of `APP_NAME` ("Rdvisio") |
| Couleur | brand colour (sage green, `#2f6b4f` by default). A warning appears if contrast is insufficient; your choice is not changed |
| Logo | "Déposez un logo ici" (drop a logo here) or **Parcourir**: PNG, JPEG, WebP or GIF (512 KB and 2048 px maximum, SVG refused), or an HTTPS address. Upload is immediate, without waiting for **Enregistrer**. It is stored in the database, so it is backed up |
| Phrase d'accroche | tagline shown on the booking page |
| Texte de confirmation | message after a booking |
| Pied de page, Lien des mentions légales | footer and legal notice link of the booking page |
| Afficher « Propulsé par Rdvisio » | untick to remove it |

The logo is shown on the booking page, the sign-in page and HTML emails. Without an uploaded logo, the administration and the browser tab show the Rdvisio sage "R" monogram; the booking page and emails show no logo. Instances that already saved a colour or a logo keep them. Prefer an uploaded logo: a remote logo reveals visitors' IP addresses to its host.

## "Vocabulaire de votre métier" (your trade's vocabulary) card

Three fields replace the words used in pages and emails: "Votre client" (client → patient), "Un rendez-vous" (→ consultation), "Vous" (→ practitioner).

## Elsewhere

- Email style and texts: **Communication › Modèles de courriels** (page 07).
- Time zone, default language, reminders, limits: **Système › Fonctionnement**.
- Waiting list and payment: **Offre**.

## Embed booking in a website

Add `?embed=1` to the page address (`/book?embed=1`) and declare the host site in `EMBED_ORIGINS` (origins separated by spaces):

```bash
EMBED_ORIGINS=https://www.example.org
```

```html
<iframe src="https://rdv.example.org/book?embed=1" title="Booking" width="100%" height="700"></iframe>
```

Without `EMBED_ORIGINS`, embedding in an iframe is refused.

## Languages

The booking page offers French and English. The client's language comes from their choice, then their browser, then the "Langue par défaut de l'établissement" setting. The admin interface stays in French.
