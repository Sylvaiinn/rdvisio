# Réserver, gérer et annuler (côté client)

Public : client. Aucun compte à créer.

## Réserver

1. Ouvrez la page de réservation (`/book`). S'il n'y a qu'un service, il s'ouvre directement.
2. Choisissez un service. Le parcours compte trois étapes : choisir un service, choisir un horaire, saisir ses coordonnées.
3. Choisissez un jour en couleur dans le calendrier, puis une heure. Les heures sont affichées dans le fuseau de l'établissement. Cochez « Afficher aussi à mon heure locale » pour voir la vôtre.
4. Si le service le propose, choisissez votre prestataire, ou « Sans préférence ».
5. Remplissez « Nom et prénom », « E-mail », « Téléphone » (obligatoire seulement si le service l'exige), les questions éventuelles et « Un message ? ».
6. Cliquez sur **Confirmer le rendez-vous**.

![Calendrier de réservation](../img/booking-calendar.png)

Si le jour est complet, un formulaire propose de s'inscrire sur la liste d'attente (page 04).

## Confirmation

La page affiche « Rendez-vous confirmé », une référence, le lien de visioconférence éventuel, et :

- **Modifier ou annuler** : le lien de gestion. Conservez-le : il remplace un compte. Il est aussi dans le courriel de confirmation.
- **Ajouter à mon agenda** : télécharge un fichier `.ics`.

La page indique aussi si le courriel de confirmation est parti. S'il n'a pas pu partir, ou si le site n'envoie pas de courriels, copiez le lien de gestion affiché.

Pour un service avec paiement par lien, le titre est « paiement à effectuer » : le rendez-vous n'est confirmé qu'à réception du paiement (page 09).

## Gérer

Le lien `/booking/<code secret>` permet de :

- **Déplacer** : choisir un autre créneau, puis **Confirmer le déplacement**. Le prestataire d'origine est conservé.
- **Annuler** : puis **Confirmer l'annulation ?**.
- **Ajouter à mon agenda** : fichier `.ics`. Un déplacement ou une annulation met à jour l'agenda du client.

Le déplacement et l'annulation sont refusés dans le délai fixé par l'établissement (« Modification impossible moins de N h avant le rendez-vous. Contactez-nous directement. »), et pour un rendez-vous passé.

![Page de gestion d'un rendez-vous](../img/manage-booking.png)

## Supprimer ses données

Si l'établissement l'active, le lien « Supprimer mes données » envoie un courriel de confirmation à l'adresse de la réservation. La suppression n'a lieu qu'après clic sur le lien reçu.

## Limites anti-abus

Par défaut : 6 réservations par heure et par adresse IP, 3 rendez-vous à venir par adresse e-mail. L'établissement peut les changer (Système › Fonctionnement).
