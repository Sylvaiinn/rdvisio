# feat-policies — politiques par service, fermetures et jours fériés

Branche `feat-policies` (port dev 3123). Migration de schéma n° 4 (voir `src/db.js`). Tests : `test/policies.test.js`, `test/closures.test.js`.

## A. Politiques par service

Trois colonnes nullables sur `services`. **Vide (NULL) = on retombe sur le réglage global** ; une valeur renseignée l'emporte, y compris `0`.

| Champ API / colonne | Sens | Vide = | Où c'est appliqué |
|---|---|---|---|
| `cancel_limit_hours` (0–720) | Annulation **et** report par le client possibles jusqu'à N h avant ; `0` = toujours possible | réglage global `cancel_limit_hours` | `bookings.js` (`cancel`, `move`), `routes-public.js` (`can_modify`, `cancel_limit_hours` renvoyé) |
| `reminder_hours` (JSON, ≤ 4 entiers 1–720) | Rappels propres au service (heures avant) | réglage global `reminders` | `mail.js` `reminders()` |
| `min_notice_hours` (0–720) | Refus de toute réservation à moins de N h | `min_notice_min` du service (le délai minimal existant, en minutes) | `slots.js` (`earliest`) → créneaux proposés **et** `check` à la création / au report |

Précisions :
- Il n'existe pas de réglage global de prévenance : le « réglage existant » est le `min_notice_min` propre à chaque service (défaut 120). `min_notice_hours`, s'il est renseigné, le remplace.
- Le personnel (création/report forcés, annulation depuis l'admin) n'est pas soumis à ces délais, comme avant.
- Rappels : la logique « réservation tardive » est conservée (si un rappel plus proche est déjà dans sa fenêtre, seul celui-là part). `reminders()` charge désormais les délais par service ; `reminders_sent` est inchangée.
- Affichage client : `/api/public/config` expose par service `cancel_limit_hours` (valeur effective) et `notice_hours` ; la page de réservation affiche « Annulation ou report possibles jusqu'à N h avant… ». La page de gestion (`manage.js`) utilisait déjà `cancel_limit_hours` : elle reçoit maintenant la valeur du service.
- Admin : l'éditeur de service a un bloc « Politiques propres à ce service » (placeholders « global », rappel de la valeur globale en haut du bloc). Validation côté serveur (`policies.js`) : entiers, bornes, ≤ 4 rappels, dédoublonnage.
- Pas de module de calcul dispersé : `src/policies.js` (`cancelLimitHours`, `reminderHours`, `noticeMin`).

## B. Fermetures et jours fériés

Une journée fermée (fuseau de l'établissement) **n'offre aucun créneau pour aucun agenda** (`slots.js`, via `closures.closedSet`), donc ni sur la page de réservation, ni au report client, ni à la réservation publique. Un rendez-vous forcé par le personnel reste possible. **Aucun rendez-vous existant n'est supprimé ni annulé.**

### Jours fériés (`src/holidays.js`)
- Liste fixe dans le code, sans appel externe : FR, BE, CH, CA-QC, DE, ES, IT, LU, PT, GB, US. Règles de calcul (pas de table annuelle) : Pâques (Meeus/Jones/Butcher), jours fixes, « n-ième lundi », « dernier lundi », lundi avant le 25 mai (Québec), reports (US : samedi → vendredi, dimanche → lundi ; GB : bank holidays de remplacement ; Fête du Canada reportée au 2 juillet si le 1er est un dimanche).
- Périmètre : jours **nationaux/fédéraux ou communs** ; les particularités régionales (cantons suisses, Länder, communautés espagnoles, Écosse/Irlande du Nord, etc.) et les jours exceptionnels ponctuels (jubilés…) ne sont pas inclus. Juneteenth US à partir de 2021.
- Chaque férié a un identifiant stable (`christmas`, `easter-monday`…). Réglages : `holiday_country` (code ou vide) et `holiday_reopened` (identifiants **laissés ouverts**). Case cochée = fermé (défaut) ; décocher = « réactiver » l'ouverture ce jour-là.
- Une date observée peut tomber l'année voisine (US 1er janv. 2022 → vendredi 31 déc. 2021) : `holidaysOnYear` en tient compte.

### Fermetures annuelles récurrentes
- Table `annual_closures(label, start_month/day, end_month/day, active)`, plusieurs possibles (50 max). Période jour/mois → jour/mois, bornes incluses ; **chevauchement d'année géré** (24 déc → 2 janv.). 29 février accepté ; 31 avril refusé.

### Conflits et courriel
- À chaque création/activation/réactivation, la réponse contient `conflicts` (liste : id, ref, nom, e-mail, service, début/fin, libellé et date de fermeture) et `conflict_count`. Pour les fermetures/fériés, on compare l'état avant/après sur 730 jours : seuls les jours **nouvellement** fermés comptent.
- `POST /api/admin/exceptions` (indisponibilités) : `conflicts` est maintenant une **liste** (avant : un nombre, `routes-admin.js` ~296) ; `conflict_count` donne le nombre. Le client admin affiche une fenêtre listant les rendez-vous.
- Option `notify: true` (case décochée par défaut) : envoie un courriel à chaque client touché via `mail.bookingClosureNotice`. Il n'existait aucun modèle « prévenir sans annuler » ni message d'annulation personnalisable par l'établissement (seul `cancel_reason` existe, par rendez-vous) : le texte est donc court, dans le même style et la même structure que `bookingCancelled` (« Bonjour X, Nous serons fermés (libellé) à la date de votre rendez-vous du … Merci de nous contacter pour le déplacer ou l'annuler. Référence »). Le rendez-vous **n'est pas annulé** ; kind d'outbox = `closure`.
- Le MCP `block_period` renvoyait déjà la liste ; inchangé.

### API admin (session ou jeton `admin`)
- `GET /api/admin/closures?year=&country=` — état (pays, fériés de l'année avec `closed`, fermetures annuelles) ; `country` = aperçu sans enregistrer.
- `PUT /api/admin/closures/holidays` `{country, reopened[], notify}`
- `POST /api/admin/closures/annual` `{label, start_day, start_month, end_day, end_month, active?, notify}` ; `PATCH …/annual/:id` (dont `active`) ; `DELETE …/annual/:id`
- Toutes les écritures sont auditées (`closures.*`, `exception.created` avec nombre de conflits et de courriels).

### Interface
Page « Agendas et horaires » : après les indisponibilités, carte « Fermetures et jours fériés » (pays, année, liste de fériés avec case, case « prévenir », fermetures annuelles avec activation/suppression). Après chaque action avec conflits : fenêtre listant les rendez-vous touchés.

## Notes de revue
- Aucune dépendance ajoutée ; tests existants inchangés et verts.
- Limites connues : une fermeture est journée entière et tous agendas ; pas de fermeture récurrente par agenda ; la liste de conflits couvre les 730 prochains jours.
