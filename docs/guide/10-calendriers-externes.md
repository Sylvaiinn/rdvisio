# Calendriers externes (iCal)

Public : administrateur. Deux sens, tous deux en lecture seule.

## Importer l'occupation d'un calendrier

Les événements occupés de votre Google Agenda, Outlook, Nextcloud ou Apple Calendar bloquent des créneaux. Il suffit du lien d'abonnement ICS, sans OAuth. CalDAV n'est pas géré.

1. **Offre › Agendas et horaires**, carte « Calendriers externes (occupation) ».
2. Cochez **Activer l'import** (désactivé par défaut).
3. **+ Ajouter** : saisissez un libellé et l'adresse (`https://…` ou `webcal://…`). Choisissez « Bloque » : un agenda précis ou « Tous les agendas ».
4. **Tester**, puis **Enregistrer**.

L'adresse est chiffrée et masquée après l'enregistrement. Réglages :

- **Actualisation** : de 15 minutes à 24 heures (1 heure par défaut). **Actualiser** force une synchronisation.
- **Autoriser les URL privées (réseau local, HTTP)** : désactivé par défaut.

Limites : fenêtre de −1 à +120 jours, 5 Mo, 5000 événements. Les événements annulés et ceux marqués « libre » sont ignorés. Une erreur de synchronisation ne bloque jamais la réservation : le dernier cache continue de servir, avec une alerte « Cache périmé » si la dernière synchronisation réussie date de plus de 3 fois la fréquence.

## Publier vos rendez-vous

**Système › Fonctionnement › Flux d'agenda (iCalendar)** : **Générer l'adresse**, puis abonnez-y votre agenda. Le flux contient les rendez-vous confirmés des prochains mois, sans nom de client. **Régénérer l'adresse** invalide l'ancienne.

Chaque client peut aussi ajouter son propre rendez-vous à son agenda (fichier `.ics`, page 06).
