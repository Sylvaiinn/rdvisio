# Premier service et horaires

Public : administrateur. Menu **Offre**.

## Créer un agenda avec ses horaires

Une instance neuve n'a aucun agenda. Un agenda est une personne, une salle ou un matériel. Sans horaires, aucun créneau n'est proposé.

1. Ouvrez **Offre › Agendas et horaires**, puis **+ Nouvel agenda**.
2. Saisissez le nom et le type (Personne, Salle, Matériel).
3. Sous « Horaires d'ouverture hebdomadaires », réglez les plages de chaque jour. **+ plage** en ajoute une. Un nouvel agenda démarre avec le lundi 09:00-12:00 et 14:00-18:00.
4. Cliquez sur **Enregistrer**.

## Créer un service

Deux voies :

- **Offre › Services › Modèles métier › Appliquer ce modèle** : un exemple prêt à l'emploi (Conseil et coaching, Coiffure et beauté, Santé et bien-être, Formation et ateliers, Artisan et services à domicile, Association et salles). Une confirmation liste ce qui sera créé. S'il n'existe aucun agenda, un modèle en crée un (« Agenda principal » ou les salles du modèle).
- **+ Nouveau service**, puis remplissez l'éditeur.

L'éditeur a cinq sections repliables :

| Section | Contenu principal |
|---|---|
| Général | nom, description, durée (30 min par défaut), marges avant et après, lieu, visioconférence, couleur, « Téléphone obligatoire », « Visible et réservable » |
| Horaires et places | places, délai minimal (120 min par défaut), « Réservable jusqu'à (jours) » (60 par défaut), « Pas des créneaux », règles propres au service (annulation, rappels, prévenance) |
| Paiement | prix, devise, lien de paiement : voir la page 09 |
| Prestataires | agendas concernés : voir les pages 03 et 05 |
| Avancé | texte de rappel propre au service, questions avant le rendez-vous |

![Éditeur de service](../img/service-editor.png)

Points utiles :

- **Pas des créneaux** : intervalle entre deux heures de début. Par défaut, la durée du service.
- **Prix** : saisi en unité de la devise (35,00). C'est une information affichée : Rdvisio ne traite aucun paiement.
- **Questions avant le rendez-vous** : types Texte court, Texte long ou Liste, avec la case « Requise ».
- **Supprimer / archiver** : un service qui a des rendez-vous est archivé (plus réservable, rendez-vous conservés). Sinon il est supprimé.

L'adresse publique du service est `/book/<identifiant>`, affichée sous son nom dans la liste.

## Fuseau, fermetures, congés

- **Système › Fonctionnement › Langue et heure** : fuseau horaire (Europe/Paris par défaut). Les horaires sont lus dans ce fuseau. Un changement avec des rendez-vous à venir demande confirmation.
- **Offre › Agendas et horaires** : « Indisponibilités (congés, absences) » avec **+ Bloquer une période** (pour un agenda ou tous), puis « Fermetures et jours fériés » (jours fériés d'un pays, fermetures annuelles). Les rendez-vous déjà pris ne sont jamais supprimés : ils sont listés.
