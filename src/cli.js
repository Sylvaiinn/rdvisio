#!/usr/bin/env node
"use strict";
const U = require("./util");
const argv = process.argv.slice(2);
const force = argv.includes("--force");
const [cmd, ...args] = argv.filter((a) => a !== "--force");
// L'application (ouverture de la base, création du schéma et du fichier .secret) n'est construite que pour les commandes qui touchent la base :
// decrypt-backup ne lit qu'un fichier et ne doit jamais ouvrir ni créer rdv.db.
const DB_COMMANDS = ["backup", "users", "reset-password", "reset-totp", "create-owner"];
const app = DB_COMMANDS.includes(cmd) ? require("./app").build({ port: 0 }) : null;
const help = `Commandes :
  backup                       sauvegarde (chiffrée si BACKUP_KEY est défini)
  decrypt-backup <fichier.db.enc> <sortie> [--force]   déchiffre une sauvegarde (BACKUP_KEY) et restaure .secret dans DATA_DIR s'il y figure ; refuse d'écraser une sortie existante sans --force
  reset-password <email>       définit un nouveau mot de passe (lu sur l'entrée standard)
  reset-totp <email>           désactive la double authentification d'un compte
  create-owner <email> <nom>   crée un propriétaire (mot de passe lu sur l'entrée standard)
  users                        liste les comptes`;
async function readLine() { let s = ""; for await (const c of process.stdin) s += c; return s.split("\n")[0].trim(); }
(async () => {
  switch (cmd) {
    case "backup":
      if (!app.cfg.backupKey) console.error("Attention : BACKUP_KEY n'est pas défini, la sauvegarde est écrite EN CLAIR (données personnelles lisibles) et NE CONTIENT PAS le secret applicatif (.secret / APP_SECRET : à conserver séparément). Définissez BACKUP_KEY pour la chiffrer : elle inclura alors le secret.");
      console.log(require("./backup").backup(app)); break;
    case "decrypt-backup": {
      const B = require("./backup");
      if (!args[0] || !args[1]) { console.error("Usage : decrypt-backup <fichier.db.enc> <sortie> [--force]"); process.exitCode = 1; break; }
      const out = require("node:path").resolve(args[1]);
      let r;
      try { r = B.restoreTo(args[0], out, process.env.BACKUP_KEY || "", { force, dataDir: process.env.DATA_DIR ? require("node:path").resolve(process.env.DATA_DIR) : require("node:path").dirname(out) }); } catch (e) { if (!(e instanceof B.BackupError)) throw e; console.error(e.message); process.exitCode = 1; break; }
      console.log("ok : " + out + " (les fichiers -wal et -shm de la cible ont été supprimés).");
      if (r.secret === "restored" || r.secret === "overwritten") console.log("Secret applicatif restauré dans .secret (permissions 600) : aucune autre clé à recopier.");
      for (const n of r.notes) console.error(n);
      break;
    }
    case "users": for (const u of app.db.prepare("SELECT id,email,role,active,totp_enabled FROM users").all()) console.log(`${u.id}\t${u.email}\t${u.role}\t${u.active ? "actif" : "inactif"}\t${u.totp_enabled ? "2FA" : "-"}`); break;
    case "reset-password": {
      const pw = await readLine(); const p = U.passwordProblem(pw); if (p) { console.error(p); process.exitCode = 1; break; }
      const r = app.db.prepare("UPDATE users SET pw_hash=? WHERE email=?").run(U.hashPassword(pw), String(args[0]).toLowerCase());
      if (!r.changes) { console.error("Compte introuvable."); process.exitCode = 1; break; }
      app.db.prepare("DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=?)").run(String(args[0]).toLowerCase());
      app.audit.log({ actorType: "system", label: "cli" }, "user.password_reset", {}, { email: args[0] }); console.log("Mot de passe mis à jour."); break;
    }
    case "reset-totp": {
      const r = app.db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL, recovery=NULL, totp_last_step=NULL WHERE email=?").run(String(args[0]).toLowerCase());
      if (!r.changes) { console.error("Compte introuvable."); process.exitCode = 1; break; }
      app.audit.log({ actorType: "system", label: "cli" }, "user.totp_reset", {}, { email: args[0] }); console.log("2FA désactivée."); break;
    }
    case "create-owner": {
      const pw = await readLine(); const p = U.passwordProblem(pw); if (p) { console.error(p); process.exitCode = 1; break; }
      if (!U.validEmail(args[0])) { console.error("E-mail invalide."); process.exitCode = 1; break; }
      app.db.prepare("INSERT INTO users(email,name,role,pw_hash,created_at) VALUES(?,?,?,?,?)").run(args[0].toLowerCase(), args[1] || args[0], "owner", U.hashPassword(pw), Date.now());
      app.audit.log({ actorType: "system", label: "cli" }, "user.created", {}, { email: args[0], role: "owner" }); console.log("Propriétaire créé."); break;
    }
    default: console.log(help);
  }
  if (app) app.db.close();
})().catch((e) => { console.error(e && e.message || e); process.exit(1); });
