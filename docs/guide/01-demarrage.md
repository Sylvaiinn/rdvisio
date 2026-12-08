# Démarrer en 5 minutes

Public : propriétaire qui déploie. Il faut un serveur avec Docker et Docker Compose, et un nom de domaine avec HTTPS (reverse proxy).

## 1. Récupérer et configurer

```bash
git clone https://github.com/Sylvaiinn/rdvisio.git && cd rdvisio
cp .env.example .env
```

Ouvrez `.env` et réglez au minimum :

```bash
PUBLIC_URL=https://rdv.example.org
TRUST_PROXY=1
SETUP_TOKEN=exemple-code-install-a-remplacer
BACKUP_KEY=exemple-phrase-longue-a-remplacer-16-car-min
```

- `PUBLIC_URL` : l'adresse publique exacte. Elle sert aux cookies, aux liens des courriels et au retour SSO.
- `TRUST_PROXY=1` : un seul relais (votre reverse proxy) devant l'application. Sans cela, toutes les visites semblent venir du proxy.
- `SETUP_TOKEN` : facultatif. S'il est défini, l'écran de création du propriétaire demande ce code. Sans lui, le premier visiteur de `/admin` devient propriétaire.
- `BACKUP_KEY` : chiffre les sauvegardes. Gardez cette phrase hors du serveur (voir la page Sauvegarde).

## 2. Lancer

```bash
docker compose up -d --build
curl -s http://127.0.0.1:3000/healthz
```

La réponse attendue est `{"ok":true}`. Le `compose.yaml` fourni publie le port 3000 sur `127.0.0.1` seulement (variables `BIND` et `PORT_HOST`), stocke les données dans le volume `rdv-data` (monté sur `/data`) et lance le conteneur en lecture seule, sans privilèges.

Placez ensuite un reverse proxy HTTPS devant. Exemple Caddy :

```
rdv.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

## 3. Créer le propriétaire

Ouvrez `https://rdv.example.org/admin`. L'écran « Bienvenue sur Rdvisio » demande :

| Champ | Remarque |
|---|---|
| Nom de l'établissement | affiché aux clients, modifiable plus tard dans Apparence |
| Votre nom | |
| Code d'installation | seulement si `SETUP_TOKEN` est défini |
| E-mail | |
| Mot de passe | 12 caractères minimum, lettres et chiffres |

Cliquez sur **Créer le compte**. L'écran ne sert qu'une fois : ensuite, la création d'un propriétaire est refusée.

![Écran de création du propriétaire](../img/setup-owner.png)

## Et après

1. Créez votre premier service : page 02.
2. Configurez l'envoi des courriels : page 07.
3. Activez la double authentification de votre compte : page 11.

La page publique de réservation est sur `/book`.
