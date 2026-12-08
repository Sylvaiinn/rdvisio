# Choix du prestataire par le client (feat-prov)

- Migration unique (fin de MIGRATIONS) : services.client_choice, resources.description/photo/photo_mime/photo_hash, bookings.resource_chosen, waitlist.resource_id.
- Paramètres (tous neutres par défaut) : service « Le client choisit son prestataire » = désactivé ; description publique d'un agenda = vide (280 car. max) ; photo = aucune (PNG/JPEG/WebP, 256 Ko, 1024 px, stockée en base). Aucun réglage global ajouté.
- Public : slots?resource=ID, POST /bookings {resource}, POST /waitlist {resource}, GET /api/public/resources/ID/photo (nosniff, CSP, ETag, 404 sans photo ou agenda inactif). Refus 400 si option désactivée, agenda inactif/non lié ou service à ressources combinées (refusé aussi à l'activation, dans les deux sens).
- Réservation sur l'agenda choisi dans la transaction existante, jamais substitué (409 slot_taken). « Sans préférence » : attribution automatique inchangée, aucun prestataire affiché.
- Prestataire affiché (si choisi) : confirmation, page de gestion, courriels (ligne de détails + jeton {{provider_name}}), ICS, page de liste d'attente ; jeton SMS via les mêmes valeurs ; export RGPD ; MCP (list_services.client_choice, create_booking.resource).
- Déplacement : créneaux filtrés sur l'agenda de la réservation ; si plus aucun créneau, message + lien pour reprendre un rendez-vous (aucun changement silencieux).
- Liste d'attente : agenda mémorisé ; une place libérée ne prévient/retient que les inscrits du même agenda ou sans préférence ; le lien d'offre préremplit le prestataire.
- Admin : audit resource.photo_set / resource.photo_removed (sans contenu), droit config:write, CSRF, limite 30 envois / 10 min.
- Limites : la fiche d'un agenda (nom, description, photo) est publique dès que l'agenda est actif ; sans liaison explicite, tous les agendas actifs sont proposés ; photo non redimensionnée.
- Propositions (non faites) : réglage pour retirer « Sans préférence » ; sélecteur de changement de prestataire dans la page de gestion ; jeton provider_name dans les textes SMS d'usine.
