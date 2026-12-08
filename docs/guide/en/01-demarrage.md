# Get started in 5 minutes

Audience: the owner who deploys. You need a server with Docker and Docker Compose, and a domain name with HTTPS (reverse proxy).

The admin interface is in French. This guide quotes its labels as they appear, with a translation the first time.

## 1. Fetch and configure

```bash
git clone https://github.com/Sylvaiinn/rdvisio.git && cd rdvisio
cp .env.example .env
```

Open `.env` and set at least:

```bash
PUBLIC_URL=https://rdv.example.org
TRUST_PROXY=1
SETUP_TOKEN=example-setup-code-to-replace
BACKUP_KEY=example-long-passphrase-to-replace-16-chars-min
```

- `PUBLIC_URL`: the exact public address. It is used for cookies, links in emails and the SSO return address.
- `TRUST_PROXY=1`: one relay (your reverse proxy) in front of the application. Without it, every visit looks like it comes from the proxy.
- `SETUP_TOKEN`: optional. If set, the owner creation screen asks for this code. Without it, the first visitor of `/admin` becomes the owner.
- `BACKUP_KEY`: encrypts the backups. Keep this passphrase off the server (see the Backup page).

## 2. Start

```bash
docker compose up -d --build
curl -s http://127.0.0.1:3000/healthz
```

The expected answer is `{"ok":true}`. The provided `compose.yaml` publishes port 3000 on `127.0.0.1` only (variables `BIND` and `PORT_HOST`), stores data in the `rdv-data` volume (mounted on `/data`) and runs the container read-only, without privileges.

Then put an HTTPS reverse proxy in front. Caddy example:

```
rdv.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

## 3. Create the owner

Open `https://rdv.example.org/admin`. The "Bienvenue sur Rdvisio" (Welcome) screen asks for:

| Field | Note |
|---|---|
| Nom de l'établissement (business name) | shown to clients, editable later in Apparence |
| Votre nom (your name) | |
| Code d'installation (setup code) | only if `SETUP_TOKEN` is set |
| E-mail | |
| Mot de passe (password) | 12 characters minimum, letters and digits |

Click **Créer le compte** (Create the account). The screen works only once: afterwards, creating an owner is refused.

![Owner creation screen](../../img/setup-owner.png)

## Next

1. Create your first service: page 02.
2. Set up email sending: page 07.
3. Turn on two-factor authentication for your account: page 11.

The public booking page is at `/book`.
