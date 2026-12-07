#!/usr/bin/env node
"use strict";
const { build } = require("./app");
const U = require("./util");
const [cmd, ...args] = process.argv.slice(2);
const app = build({ port: 0 });
const help = `Commandes :
  backup                       sauvegarde (chiffrée si BACKUP_KEY est défini)
  decrypt-backup <fichier> <sortie>   déchiffre une sauvegarde (BACKUP_KEY)
  reset-password <email>       définit un nouveau mot de passe (lu sur l'entrée standard)
  reset-totp <email>           désactive la double authentification d'un compte
  create-owner <email> <nom>   crée un propriétaire (mot de passe lu sur l'entrée standard)
  users                        liste les comptes`;
async function readLine() { let s = ""; for await (const c of process.stdin) s += c; return s.split("\n")[0].trim(); }
(async () => {
  switch (cmd) {
    case "backup": console.log(require("./backup").backup(app)); break;
    case "decrypt-backup": require("node:fs").writeFileSync(args[1], require("./backup").decryptFile(args[0], app.cfg.backupKey), { mode: 0o600 }); console.log("ok"); break;
    case "users": for (const u of app.db.prepare("SELECT id,email,role,active,totp_enabled FROM users").all()) console.log(`${u.id}\t${u.email}\t${u.role}\t${u.active ? "actif" : "inactif"}\t${u.totp_enabled ? "2FA" : "-"}`); break;
    case "reset-password": {
      const pw = await readLine(); const p = U.passwordProblem(pw); if (p) { console.error(p); process.exitCode = 1; break; }
      const r = app.db.prepare("UPDATE users SET pw_hash=? WHERE email=?").run(U.hashPassword(pw), String(args[0]).toLowerCase());
      if (!r.changes) { console.error("Compte introuvable."); process.exitCode = 1; break; }
      app.db.prepare("DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=?)").run(String(args[0]).toLowerCase());
      app.audit.log({ actorType: "system", label: "cli" }, "user.password_reset", {}, { email: args[0] }); console.log("Mot de passe mis à jour."); break;
    }
    case "reset-totp": {
      const r = app.db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE email=?").run(String(args[0]).toLowerCase());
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
  app.db.close();
})();
