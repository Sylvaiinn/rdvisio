"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const env = process.env;
const bool = (v, d = false) => (v === undefined || v === "" ? d : /^(1|true|yes|on)$/i.test(v));
const int = (v, d) => (v === undefined || v === "" || isNaN(+v) ? d : +v);

/** Un émetteur ne porte jamais d'identifiants (user:pass@, mot de passe seul compris). */
function oidcIssuer(v) {
  let u; try { u = new URL(v); } catch { u = null; }
  if ((u && (u.username || u.password)) || /^[a-z][a-z0-9+.-]*:\/\/[^\/?#]*@/i.test(v)) throw new Error("OIDC_ISSUER ne doit pas contenir d'identifiants (user:pass@).");
  return v;
}

function load() {
  const dataDir = path.resolve(env.DATA_DIR || "./data");
  process.umask(0o077); // fichiers créés par l'application (base, journaux WAL, sauvegardes) : lisibles par le seul propriétaire
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dataDir, 0o700); } catch { /* volume monté par un autre utilisateur : on garde ses droits */ }
  // Secret applicatif : variable d'environnement, ou généré une fois et conservé (600).
  let secret = env.APP_SECRET;
  if (!secret) {
    const f = path.join(dataDir, ".secret");
    if (fs.existsSync(f)) secret = fs.readFileSync(f, "utf8").trim();
    else { secret = crypto.randomBytes(48).toString("base64url"); fs.writeFileSync(f, secret, { mode: 0o600 }); }
  }
  const publicUrl = (env.PUBLIC_URL || `http://localhost:${int(env.PORT, 3000)}`).replace(/\/+$/, "");
  if (env.OIDC_ISSUER) oidcIssuer(env.OIDC_ISSUER);
  return {
    port: int(env.PORT, 3000),
    host: env.HOST || "0.0.0.0",
    dataDir,
    dbFile: path.join(dataDir, "rdv.db"),
    secret,
    publicUrl,
    https: publicUrl.startsWith("https://"),
    trustProxy: int(env.TRUST_PROXY, 0),
    appName: env.APP_NAME || "Rdvisio",
    smtp: env.SMTP_URL ? { ...require("./smtp").parseUrl(env.SMTP_URL), from: env.SMTP_FROM || "" } : null,
    oidc: env.OIDC_ISSUER && env.OIDC_CLIENT_ID ? {
      issuer: oidcIssuer(env.OIDC_ISSUER).replace(/\/+$/, ""), clientId: env.OIDC_CLIENT_ID, clientSecret: env.OIDC_CLIENT_SECRET || "",
      scopes: env.OIDC_SCOPES || "openid email profile", groupsClaim: env.OIDC_GROUPS_CLAIM || "groups",
      adminGroup: env.OIDC_ADMIN_GROUP || "", staffGroup: env.OIDC_STAFF_GROUP || "",
      defaultRole: env.OIDC_DEFAULT_ROLE || "none", label: env.OIDC_LABEL || "Connexion SSO",
    } : null,
    localAuth: bool(env.AUTH_LOCAL, true),
    mcp: bool(env.MCP_ENABLED, true),
    webhooks: bool(env.WEBHOOKS_ENABLED, false),
    allowPrivateWebhooks: bool(env.ALLOW_PRIVATE_WEBHOOKS, false),
    auditStdout: bool(env.AUDIT_STDOUT, false),
    auditRetentionDays: int(env.AUDIT_RETENTION_DAYS, 365),
    ipRetentionDays: int(env.IP_RETENTION_DAYS, 90),
    siem: env.SIEM_URL ? { url: env.SIEM_URL, secret: env.SIEM_SECRET || "" } : null,
    embedOrigins: (env.EMBED_ORIGINS || "").split(/[\s,]+/).filter(Boolean),
    backupDir: env.BACKUP_DIR ? path.resolve(env.BACKUP_DIR) : path.join(dataDir, "backups"),
    backupKey: env.BACKUP_KEY || "",
    backupKeep: int(env.BACKUP_KEEP, 14),
    backupAuto: bool(env.BACKUP_AUTO, true),
    sessionHours: int(env.SESSION_HOURS, 12),
    updateRepo: env.UPDATE_REPO || "Sylvaiinn/rdvisio",   // dépôt GitHub interrogé (si update_check est activé)
    updaterDir: env.RDV_UPDATER_DIR ? path.resolve(env.RDV_UPDATER_DIR) : "", // dossier d'échange avec le service de l'hôte (absent = bouton masqué)
    logRequests: bool(env.LOG_REQUESTS, true),
    setupToken: env.SETUP_TOKEN || "",                     // facultatif : si défini, la création du propriétaire (écran d'installation) l'exige
    // variables d'environnement définies : elles priment sur les réglages d'intégration de l'administration (n13)
    envLocked: { mcp: env.MCP_ENABLED !== undefined && env.MCP_ENABLED !== "", webhooks: env.WEBHOOKS_ENABLED !== undefined && env.WEBHOOKS_ENABLED !== "", allowPrivateWebhooks: env.ALLOW_PRIVATE_WEBHOOKS !== undefined && env.ALLOW_PRIVATE_WEBHOOKS !== "", siem: !!env.SIEM_URL },
  };
}
module.exports = { load };
