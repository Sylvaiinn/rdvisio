# Politique de sécurité

## Signaler une vulnérabilité

Écrivez en privé au mainteneur (adresse à renseigner dans le dépôt) ou ouvrez une « security advisory » privée. Merci de ne pas publier de détails avant correction. Réponse sous 7 jours, correctif visé sous 30 jours.

## Modèle de menace

| Menace | Parade |
|---|---|
| Robots qui saturent l'agenda | champ piège, ticket HMAC à usage unique, délai minimal, quotas par IP / service / e-mail |
| Devinette d'un lien de gestion | secret de 192 bits, stocké haché, `Referrer-Policy: no-referrer`, limitation par IP |
| Vol de session | cookie `HttpOnly`, `SameSite=Lax`, `__Host-` en HTTPS, expiration 12 h, invalidation au changement de mot de passe |
| CSRF | jeton par session en en-tête + contrôle de l'en-tête `Origin` |
| XSS | aucun HTML construit par concaténation ; CSP `script-src 'self'; style-src 'self'` |
| Force brute | scrypt, 6 échecs par compte / 20 par IP en 15 min, journalisés |
| Injection SQL | requêtes préparées exclusivement |
| Injection de formule dans les exports CSV | préfixe `'` sur les cellules dangereuses |
| SSRF par webhook | HTTPS exigé, résolution DNS contrôlée, adresses privées refusées, redirections non suivies |
| Fuite de la base | mots de passe scrypt, secrets TOTP chiffrés AES-256-GCM, jetons d'API hachés, sauvegardes chiffrables |
| Abus d'un jeton d'API / d'un assistant IA | portées, restriction par service, expiration, envoi de messages désactivé par défaut côté MCP, journal « via jeton » |
| Usurpation SSO | rattachement par `sub`, jamais par e-mail ; `state`, `nonce` et PKCE vérifiés |

## Limites connues

- Le TOTP dispose de 8 codes de secours à usage unique ; prévoyez malgré tout un second propriétaire ou l'accès CLI (`reset-totp`).
- La limitation de débit est en mémoire : elle repart de zéro au redémarrage et ne se partage pas entre instances.
- L'`id_token` OIDC est contrôlé (émetteur, audience, nonce, expiration) mais sa signature n'est pas vérifiée : il provient directement du point de terminaison par TLS (OIDC Core §3.1.3.7).
- Les notes saisies par les clients sont stockées en clair dans SQLite : chiffrez le disque de l'hôte pour les données sensibles. L'application n'est pas certifiée hébergeur de données de santé.
