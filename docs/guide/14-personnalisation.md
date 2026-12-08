# Personnaliser l'apparence

Public : administrateur. Menu **Apparence**. Cliquez sur **Enregistrer** en bas de la page.

## Carte « Marque »

| Champ | Effet |
|---|---|
| Nom affiché | par défaut la valeur de `APP_NAME` (« Rdvisio ») |
| Couleur | couleur de marque (sauge, `#2f6b4f` par défaut). Un avertissement apparaît si le contraste est insuffisant ; votre choix n'est pas modifié |
| Logo | « Déposez un logo ici » ou **Parcourir** : PNG, JPEG, WebP ou GIF (512 Ko et 2048 px maximum, SVG refusé), ou adresse HTTPS. L'envoi est immédiat, sans attendre **Enregistrer**. Il est stocké dans la base, donc sauvegardé |
| Phrase d'accroche | affichée sur la page de réservation |
| Texte de confirmation | message après une réservation |
| Pied de page, Lien des mentions légales | en bas de la page de réservation |
| Afficher « Propulsé par Rdvisio » | décochez pour le retirer |

Le logo est affiché sur la réservation, la connexion et les courriels HTML. Sans logo téléversé, l'administration et l'onglet du navigateur montrent le monogramme « R » sauge de Rdvisio ; la page de réservation et les courriels n'affichent pas de logo. Les instances qui ont déjà enregistré une couleur ou un logo les gardent. Préférez un logo téléversé : un logo distant révèle l'adresse IP des visiteurs à son hébergeur.

## Carte « Vocabulaire de votre métier »

Trois champs remplacent les mots des pages et des courriels : « Votre client » (client → patient), « Un rendez-vous » (→ consultation), « Vous » (→ praticien).

## Ailleurs

- Style et textes des courriels : **Communication › Modèles de courriels** (page 07).
- Fuseau, langue par défaut, rappels, limites : **Système › Fonctionnement**.
- Liste d'attente et paiement : **Offre**.

## Intégrer la réservation dans un site

Ajoutez `?embed=1` à l'adresse de la page (`/book?embed=1`) et déclarez le site hôte dans `EMBED_ORIGINS` (origines séparées par des espaces) :

```bash
EMBED_ORIGINS=https://www.example.org
```

```html
<iframe src="https://rdv.example.org/book?embed=1" title="Réservation" width="100%" height="700"></iframe>
```

Sans `EMBED_ORIGINS`, l'intégration en iframe est refusée.

## Langues

La page de réservation propose le français et l'anglais. La langue du client vient de son choix, puis de son navigateur, puis du réglage « Langue par défaut de l'établissement ». L'administration reste en français.
