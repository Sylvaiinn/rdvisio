# Dépannage (FAQ)

## Je n'arrive pas à créer le propriétaire

- « Code d'installation requis ou incorrect » : `SETUP_TOKEN` est défini. Saisissez sa valeur, ou retirez-la de `.env` puis relancez.
- « L'installation est déjà faite » : un compte existe. Utilisez `docker compose exec rdv node src/cli.js users` pour les lister, `create-owner <e-mail> <nom>` pour en créer un.
- Trop de tentatives : attendez 10 minutes.

## J'ai perdu mon mot de passe ou ma double authentification

```bash
echo 'NouveauMotDePasse42' | docker compose exec -T rdv node src/cli.js reset-password moi@example.org
docker compose exec rdv node src/cli.js reset-totp moi@example.org
```

## Aucun créneau n'apparaît

Vérifiez, dans l'ordre : le service est « Visible et réservable » ; il a au moins un agenda actif avec des horaires ; le délai minimal et « Réservable jusqu'à (jours) » laissent des dates ; aucune indisponibilité, fermeture, jour férié ou calendrier externe ne bloque ; « Réservations en ligne ouvertes » est coché (**Système › Fonctionnement**). Si le service exige tous les agendas, l'un d'eux est peut-être inactif.

## Les clients ne reçoivent pas de courriel

Ouvrez **Communication › Courriels (SMTP)** : la carte indique si un serveur est configuré. Utilisez **Tester**, lisez la « File d'envoi » (statut et erreur). Vérifiez aussi les courriers indésirables. Sans SMTP, la page de confirmation affiche le lien de gestion à conserver.

## Les limites par IP touchent tout le monde

`TRUST_PROXY` est mal réglé : derrière un reverse proxy, mettez 1 (2 avec un CDN devant).

## La connexion SSO échoue

Vérifiez l'adresse de retour déclarée chez le fournisseur, l'URL de l'émetteur et `PUBLIC_URL` en `https://`. Cliquez sur **Tester la configuration**. Si le fournisseur ne marque pas l'e-mail comme vérifié, voir « Règles communes » (page 11).

## `/healthz` répond 503

La configuration ne se lit pas, ou un secret enregistré est illisible (le `.secret` ou `APP_SECRET` ne correspond plus aux données). Restaurez avec `decrypt-backup` (page 15). Le détail est dans les journaux : `docker compose logs rdv`.

## Le bouton « Mettre à jour » est absent

Il faut : `RDV_UPDATER_DIR` défini avec le dossier monté, la vérification activée, une version plus récente et le rôle propriétaire (page 16).

## Les calendriers externes ne se synchronisent pas

Vérifiez que l'import est activé, que l'adresse est en HTTPS (ou autorisez les URL privées), puis cliquez sur **Actualiser** : l'erreur s'affiche dans la ligne du calendrier.
