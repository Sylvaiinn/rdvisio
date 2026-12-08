"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DAY = 86400000;
/** Dérivation de la clé : v1/v2 = scrypt par défaut (N=2^14) ; v3 = N=2^17, r=8, p=1 (128 Mio). */
const KDF = { RDVB1: { N: 16384, r: 8, p: 1 }, RDVB2: { N: 16384, r: 8, p: 1 }, RDVB3: { N: 131072, r: 8, p: 1 } };
const deriveKey = (key, salt, magic) => { const { N, r, p } = KDF[magic]; return crypto.scryptSync(key, salt, 32, { N, r, p, maxmem: 512 * 1024 * 1024 }); };
const FILE_RE = /^rdv-.*\.db(\.enc)?$/;
/** Horodatage à la milliseconde : 20261208T101530123Z. */
const stampOf = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z/, "$1Z");

/** Copie cohérente de la base (VACUUM INTO). Avec BACKUP_KEY : enveloppe chiffrée AES-256-GCM « RDVB3 » (v2 + scrypt plus coûteux ; v1 et v2 restent lisibles) contenant la base ET le secret applicatif ;
 *  sans clé : base seule, en clair, jamais le secret. Retourne le chemin du fichier. */
function backup(app) {
  const { cfg, db } = app;
  fs.mkdirSync(cfg.backupDir, { recursive: true, mode: 0o700 });
  if (cfg.backupDir === path.join(cfg.dataDir || "", "backups")) { try { fs.chmodSync(cfg.backupDir, 0o700); } catch { /* sans gravité */ } }
  const ext = cfg.backupKey ? ".db.enc" : ".db";
  let stamp = stampOf(), out = path.join(cfg.backupDir, `rdv-${stamp}${ext}`);
  for (let n = 1; fs.existsSync(out); n++) out = path.join(cfg.backupDir, `rdv-${stamp}-${n}${ext}`); // jamais d'écrasement, même dans la même milliseconde
  const tmp = path.join(cfg.backupDir, `.tmp-${stamp}-${process.pid}-${crypto.randomBytes(3).toString("hex")}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    if (cfg.backupKey) {
      const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
      const key = deriveKey(cfg.backupKey, salt, "RDVB3");
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      // clair chiffré : [4 octets longueur du secret][secret UTF-8][base SQLite]
      const sec = Buffer.from(String(cfg.secret || ""), "utf8"), len = Buffer.alloc(4); len.writeUInt32BE(sec.length);
      const data = Buffer.concat([c.update(Buffer.concat([len, sec, fs.readFileSync(tmp)])), c.final()]);
      fs.writeFileSync(out, Buffer.concat([Buffer.from("RDVB3"), salt, iv, c.getAuthTag(), data]), { mode: 0o600 });
    } else {
      fs.copyFileSync(tmp, out); fs.chmodSync(out, 0o600);
    }
  } finally { try { fs.unlinkSync(tmp); } catch {} }
  // rotation : on garde les N plus récentes du MÊME type (chiffrées ou non), sans toucher à l'autre
  const files = fs.readdirSync(cfg.backupDir).filter((f) => FILE_RE.test(f) && f.endsWith(ext) && (ext === ".db.enc" || !f.endsWith(".enc"))).sort();
  for (const f of files.slice(0, Math.max(0, files.length - cfg.backupKeep))) fs.unlinkSync(path.join(cfg.backupDir, f));
  return out;
}

/** Dernière sauvegarde : { at (ms, date de modification), name, encrypted } ou null. */
function lastBackup(cfg) {
  let best = null;
  try {
    for (const f of fs.readdirSync(cfg.backupDir)) {
      if (!FILE_RE.test(f)) continue;
      const m = fs.statSync(path.join(cfg.backupDir, f)).mtimeMs;
      if (!best || m > best.at) best = { at: Math.round(m), name: f, encrypted: f.endsWith(".enc") };
    }
  } catch { /* dossier absent : aucune sauvegarde */ }
  return best;
}
/** La sauvegarde contient-elle le secret applicatif ? (enveloppe chiffrée v2 uniquement ; lit 5 octets de l'en-tête) */
function hasSecret(cfg, name) {
  if (!name || !name.endsWith(".enc")) return false;
  try { const fd = fs.openSync(path.join(cfg.backupDir, name), "r"); try { const b = Buffer.alloc(5); fs.readSync(fd, b, 0, 5, 0); return b.toString() === "RDVB2" || b.toString() === "RDVB3"; } finally { fs.closeSync(fd); } } catch { return false; }
}
/** Sauvegarde si la dernière a plus de 24 h (ou n'existe pas). Retourne le chemin, ou null si rien à faire. */
function backupIfDue(app, now = Date.now()) {
  const last = lastBackup(app.cfg);
  return last && now - last.at < DAY ? null : backup(app);
}

class BackupError extends Error {}
/** Déchiffre un fichier .db.enc (v2 : base + secret ; v1 : base seule). Retourne { db, secret|null, version }. Messages destinés à l'exploitant. */
function openBackup(file, key) {
  if (!key) throw new BackupError("BACKUP_KEY absent : définissez la clé utilisée lors de la sauvegarde (variable d'environnement BACKUP_KEY).");
  let b;
  try { b = fs.readFileSync(file); } catch (e) { throw new BackupError(`Fichier illisible : ${file} (${e.code || e.message}).`); }
  const magic = b.subarray(0, 5).toString();
  if (b.length < 49 || !KDF[magic]) throw new BackupError("Format inconnu : ce fichier n'est pas une sauvegarde chiffrée Rdvisio (.db.enc). Une sauvegarde .db en clair se copie directement.");
  const salt = b.subarray(5, 21), iv = b.subarray(21, 33), tag = b.subarray(33, 49), data = b.subarray(49);
  let plain;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", deriveKey(key, salt, magic), iv); d.setAuthTag(tag);
    plain = Buffer.concat([d.update(data), d.final()]);
  } catch { throw new BackupError("Déchiffrement impossible : BACKUP_KEY incorrecte (ou fichier altéré)."); }
  if (magic === "RDVB1") return { db: plain, secret: null, version: 1 };
  const n = plain.length >= 4 ? plain.readUInt32BE(0) : -1;
  if (n < 0 || 4 + n > plain.length) throw new BackupError("Sauvegarde corrompue (enveloppe v2 invalide).");
  return { db: plain.subarray(4 + n), secret: n ? plain.subarray(4, 4 + n).toString("utf8") : null, version: magic === "RDVB3" ? 3 : 2 };
}
/** Compatibilité : base seule. */
function decryptFile(file, key) { return openBackup(file, key).db; }
/** Déchiffre vers `out` via un fichier temporaire voisin puis rename ; supprime les -wal/-shm de la cible. Refuse d'écraser sans `force`.
 *  Restaure aussi le secret dans `<dataDir>/.secret` (600) s'il est présent, absent ou identique ; différent : refus sans `force` ; APP_SECRET défini : jamais écrasé.
 *  Retourne { out, secret: "restored"|"same"|"overwritten"|"env"|"none-v1"|"none", notes: [messages] } (jamais la valeur du secret). */
function restoreTo(file, out, key, { force = false, dataDir = path.dirname(out), env = process.env } = {}) {
  if (fs.existsSync(out) && !force) throw new BackupError(`${out} existe déjà : refus de l'écraser. Arrêtez le service, sauvegardez ce fichier, puis relancez avec --force.`);
  const { db, secret, version } = openBackup(file, key);
  const notes = [];
  let status = "none", target = null;
  if (secret) {
    target = path.join(dataDir, ".secret");
    if (env.APP_SECRET) {
      status = "env";
      notes.push(env.APP_SECRET === secret
        ? "APP_SECRET est défini et identique au secret de la sauvegarde : .secret non écrit."
        : "Attention : APP_SECRET est défini et DIFFÈRE du secret de la sauvegarde ; il n'a pas été écrasé et .secret n'a pas été écrit. Pour lire les secrets enregistrés, retirez APP_SECRET et relancez la restauration.");
    } else if (fs.existsSync(target)) {
      let cur = ""; try { cur = fs.readFileSync(target, "utf8").trim(); } catch {}
      if (cur === secret) { status = "same"; notes.push("Le secret applicatif existant est identique à celui de la sauvegarde."); }
      else if (!force) throw new BackupError(`${target} existe déjà avec un secret DIFFÉRENT de celui de la sauvegarde : refus de l'écraser (les secrets déjà enregistrés avec l'ancien deviendraient illisibles). Utilisez un DATA_DIR neuf, ou --force pour le remplacer.`);
      else status = "overwritten";
    } else status = "restored";
  } else if (version === 1) { status = "none-v1"; notes.push("Cette sauvegarde (format v1) ne contient pas le secret applicatif : restaurez .secret ou APP_SECRET d'origine, sinon les mots de passe SMTP, 2FA, SSO, webhooks et calendriers seront illisibles."); }
  else notes.push("La sauvegarde ne contient pas de secret applicatif : restaurez .secret ou APP_SECRET d'origine.");
  const tmp = `${out}.restore-${process.pid}.tmp`, stmp = target && `${target}.restore-${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, db, { mode: 0o600 });
    if (status === "restored" || status === "overwritten") { fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 }); fs.writeFileSync(stmp, secret, { mode: 0o600 }); }
    fs.renameSync(tmp, out);
    if (stmp && fs.existsSync(stmp)) { fs.renameSync(stmp, target); fs.chmodSync(target, 0o600); }
  } finally { for (const f of [tmp, stmp]) if (f) try { fs.unlinkSync(f); } catch {} }
  for (const sfx of ["-wal", "-shm"]) try { fs.unlinkSync(out + sfx); } catch {}
  return { out, secret: status, notes };
}
module.exports = { backup, backupIfDue, lastBackup, hasSecret, decryptFile, openBackup, restoreTo, BackupError };
