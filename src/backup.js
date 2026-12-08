"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DAY = 86400000;
const FILE_RE = /^rdv-.*\.db(\.enc)?$/;
/** Horodatage à la milliseconde : 20261208T101530123Z. */
const stampOf = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z/, "$1Z");

/** Copie cohérente de la base (VACUUM INTO), chiffrée AES-256-GCM si BACKUP_KEY est défini. Retourne le chemin du fichier. */
function backup(app) {
  const { cfg, db } = app;
  fs.mkdirSync(cfg.backupDir, { recursive: true, mode: 0o700 });
  const ext = cfg.backupKey ? ".db.enc" : ".db";
  let stamp = stampOf(), out = path.join(cfg.backupDir, `rdv-${stamp}${ext}`);
  for (let n = 1; fs.existsSync(out); n++) out = path.join(cfg.backupDir, `rdv-${stamp}-${n}${ext}`); // jamais d'écrasement, même dans la même milliseconde
  const tmp = path.join(cfg.backupDir, `.tmp-${stamp}-${process.pid}-${crypto.randomBytes(3).toString("hex")}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    if (cfg.backupKey) {
      const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
      const key = crypto.scryptSync(cfg.backupKey, salt, 32);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([c.update(fs.readFileSync(tmp)), c.final()]);
      fs.writeFileSync(out, Buffer.concat([Buffer.from("RDVB1"), salt, iv, c.getAuthTag(), data]), { mode: 0o600 });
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
/** Sauvegarde si la dernière a plus de 24 h (ou n'existe pas). Retourne le chemin, ou null si rien à faire. */
function backupIfDue(app, now = Date.now()) {
  const last = lastBackup(app.cfg);
  return last && now - last.at < DAY ? null : backup(app);
}

class BackupError extends Error {}
/** Déchiffre un fichier .db.enc ; messages d'erreur destinés à l'exploitant (clé absente, clé fausse, format inconnu). */
function decryptFile(file, key) {
  if (!key) throw new BackupError("BACKUP_KEY absent : définissez la clé utilisée lors de la sauvegarde (variable d'environnement BACKUP_KEY).");
  let b;
  try { b = fs.readFileSync(file); } catch (e) { throw new BackupError(`Fichier illisible : ${file} (${e.code || e.message}).`); }
  if (b.length < 49 || b.subarray(0, 5).toString() !== "RDVB1") throw new BackupError("Format inconnu : ce fichier n'est pas une sauvegarde chiffrée Rdvisio (.db.enc). Une sauvegarde .db en clair se copie directement.");
  const salt = b.subarray(5, 21), iv = b.subarray(21, 33), tag = b.subarray(33, 49), data = b.subarray(49);
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", crypto.scryptSync(key, salt, 32), iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]);
  } catch { throw new BackupError("Déchiffrement impossible : BACKUP_KEY incorrecte (ou fichier altéré)."); }
}
/** Déchiffre vers `out` via un fichier temporaire voisin puis rename ; supprime les -wal/-shm de la cible. Refuse d'écraser sans `force`. */
function restoreTo(file, out, key, { force = false } = {}) {
  if (fs.existsSync(out) && !force) throw new BackupError(`${out} existe déjà : refus de l'écraser. Arrêtez le service, sauvegardez ce fichier, puis relancez avec --force.`);
  const data = decryptFile(file, key);
  const tmp = `${out}.restore-${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, out);
  } finally { try { fs.unlinkSync(tmp); } catch {} }
  for (const sfx of ["-wal", "-shm"]) try { fs.unlinkSync(out + sfx); } catch {}
  return out;
}
module.exports = { backup, backupIfDue, lastBackup, decryptFile, restoreTo, BackupError };
