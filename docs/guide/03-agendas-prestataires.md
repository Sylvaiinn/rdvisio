# Agendas et prestataires

Public : administrateur.

## Plusieurs agendas pour un service

Dans l'éditeur du service, section **Prestataires**, cochez les agendas concernés. Aucun coché signifie « tous les agendas actifs ».

Par défaut, un seul agenda suffit pour un rendez-vous. Rdvisio prend le premier libre, en commençant par la plus petite valeur du champ **Priorité** de l'agenda. À égalité, c'est l'ordre d'affichage.

## Laisser le client choisir son prestataire

Cochez **Le client choisit son prestataire** (désactivé par défaut). Le client voit alors :

- « Sans préférence » : le premier créneau libre lui est attribué ;
- puis chaque agenda actif coché, avec sa photo et sa description.

Les créneaux affichés sont ceux du prestataire choisi. Le prestataire figure dans la confirmation, la page de gestion, les courriels, le fichier `.ics` et la liste d'attente. Un déplacement par le client conserve le prestataire ; s'il n'a aucun créneau libre, le client en est informé et rien ne change sans son accord.

## Préparer la fiche publique d'un agenda

Dans **Offre › Agendas et horaires › Modifier** :

- **Nom** : il devient public dès que le choix du prestataire est activé.
- **Description publique** : 280 caractères au plus.
- **Photo** : ajoutable après le premier enregistrement.
- **Actif** : décochez pour retirer l'agenda sans le supprimer.

## Limites

- Le choix du prestataire est incompatible avec **Exiger TOUS les agendas** (page 05) : la case est alors grisée.
- Supprimer un agenda est refusé s'il reste des rendez-vous à venir sur cet agenda ou s'il est le dernier actif.
- Deux services qui partagent un agenda ne se chevauchent jamais.
