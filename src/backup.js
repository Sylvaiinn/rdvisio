"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

/** Copie cohérente de la base (VACUUM INTO), chiffrée AES-256-GCM si BACKUP_KEY est défini. */
function backup(app) {
  const { cfg, db } = app;
  fs.mkdirSync(cfg.backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z/, "Z");
  const tmp = path.join(cfg.backupDir, `.tmp-${stamp}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  let out;
  if (cfg.backupKey) {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(cfg.backupKey, salt, 32);
    const c = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([c.update(fs.readFileSync(tmp)), c.final()]);
    out = path.join(cfg.backupDir, `rdv-${stamp}.db.enc`);
    fs.writeFileSync(out, Buffer.concat([Buffer.from("RDVB1"), salt, iv, c.getAuthTag(), data]), { mode: 0o600 });
  } else {
    out = path.join(cfg.backupDir, `rdv-${stamp}.db`);
    fs.copyFileSync(tmp, out); fs.chmodSync(out, 0o600);
  }
  fs.unlinkSync(tmp);
  const files = fs.readdirSync(cfg.backupDir).filter((f) => /^rdv-.*\.db(\.enc)?$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - cfg.backupKeep))) fs.unlinkSync(path.join(cfg.backupDir, f));
  return out;
}
function decryptFile(file, key) {
  const b = fs.readFileSync(file);
  if (b.subarray(0, 5).toString() !== "RDVB1") throw new Error("format inconnu");
  const salt = b.subarray(5, 21), iv = b.subarray(21, 33), tag = b.subarray(33, 49), data = b.subarray(49);
  const d = crypto.createDecipheriv("aes-256-gcm", crypto.scryptSync(key, salt, 32), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}
module.exports = { backup, decryptFile };
