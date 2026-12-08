"use strict";
// Sauvegarde chiffrée v2 : la base ET le secret applicatif ; restauration complète avec une seule clé (BACKUP_KEY).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { boot } = require("./helper");
const U = require("../src/util");
const B = require("../src/backup");

const CLI = path.join(__dirname, "..", "src", "cli.js");
const KEY = "cle-de-sauvegarde-de-test";
const PW = "Un-mot-de-passe-solide-42";
const SMTP_PASS = "motdepasse-smtp-ultra-secret";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rdv-bs-"));
function cli(args, env = {}) {
  const e = { ...process.env, LOG_REQUESTS: "false", ...env };
  delete e.APP_SECRET; if (env.APP_SECRET) e.APP_SECRET = env.APP_SECRET;
  const r = spawnSync(process.execPath, [CLI, ...args], { env: e, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
let t, S, totpSecret, bdir, file, secret;
test.before(async () => {
  delete process.env.APP_SECRET;
  bdir = tmp();
  t = await boot({ BACKUP_KEY: KEY, BACKUP_DIR: bdir });
  S = await t.session();
  secret = t.app.cfg.secret;
  let r = await t.api("PUT", "/api/admin/smtp", { host: "smtp.example.org", port: 587, secure: "starttls", user: "u", password: SMTP_PASS, from: "a@example.org" }, S);
  assert.equal(r.status, 200, r.text);
  r = await t.api("POST", "/api/admin/me/totp/start", {}, S); totpSecret = r.json.secret;
  r = await t.api("POST", "/api/admin/me/totp/enable", { code: U.totpAt(totpSecret) }, S); assert.equal(r.status, 200, r.text);
  file = B.backup(t.app);
});
test.after(async () => { await t.stop(); fs.rmSync(bdir, { recursive: true, force: true }); });

test("format v3 : en-tête RDVB3, le secret n'apparaît pas en clair dans le fichier, API secret_included", async () => {
  assert.equal(fs.readFileSync(file).subarray(0, 5).toString(), "RDVB3");
  assert.ok(!fs.readFileSync(file).includes(Buffer.from(secret)));
  const u = await t.api("GET", "/api/admin/update", undefined, S);
  assert.equal(u.json.backup.secret_included, true);
  assert.equal(u.json.backup.encrypted, true);
  assert.ok(!u.text.includes(secret));
  assert.equal(B.decryptFile(file, KEY).subarray(0, 15).toString(), "SQLite format 3");
});

test("restauration complète sur DATA_DIR vide avec la seule clé : site fonctionnel, SMTP lisible, TOTP utilisable", async () => {
  const dir = tmp(); let t2;
  try {
    const r = cli(["decrypt-backup", file, path.join(dir, "rdv.db")], { DATA_DIR: dir, BACKUP_KEY: KEY });
    assert.equal(r.code, 0, r.err);
    assert.equal(fs.readFileSync(path.join(dir, ".secret"), "utf8"), secret);
    assert.equal(fs.statSync(path.join(dir, ".secret")).mode & 0o777, 0o600);
    assert.ok(!(r.out + r.err).includes(secret), "pas de fuite du secret dans la sortie");
    assert.match(r.out, /Secret applicatif restauré/);
    t2 = await boot({ DATA_DIR: dir, BACKUP_KEY: KEY, BACKUP_DIR: path.join(dir, "bk") });
    assert.equal(t2.app.cfg.secret, secret);
    assert.equal((await t2.api("GET", "/api/public/config")).status, 200);
    assert.equal(t2.app.mail.smtpConfig().pass, SMTP_PASS);
    assert.deepEqual(t2.app.secrets.unreadable(), []);
    assert.equal((await t2.api("GET", "/healthz")).status, 200);
    let l = await t2.api("POST", "/api/admin/login", { email: "owner@example.org", password: PW });
    assert.equal(l.status, 401); assert.equal(l.json.totp_required, true);
    l = await t2.api("POST", "/api/admin/login", { email: "owner@example.org", password: PW, totp: U.totpAt(totpSecret, Date.now() + 30000) }); // pas suivant : le code d'activation n'est plus rejouable
    assert.equal(l.status, 200, l.text);
  } finally { if (t2) await t2.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ancien format v1 : lisible, message clair que le secret n'y figure pas, aucun .secret écrit", () => {
  const dir = tmp();
  try {
    const raw = B.decryptFile(file, KEY);
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync(KEY, salt, 32), iv);
    const data = Buffer.concat([c.update(raw), c.final()]);
    const v1 = path.join(dir, "rdv-v1.db.enc");
    fs.writeFileSync(v1, Buffer.concat([Buffer.from("RDVB1"), salt, iv, c.getAuthTag(), data]));
    const target = path.join(dir, "data"); fs.mkdirSync(target);
    const r = cli(["decrypt-backup", v1, path.join(target, "rdv.db")], { DATA_DIR: target, BACKUP_KEY: KEY });
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /format v1.*ne contient pas le secret/);
    assert.deepEqual(fs.readdirSync(target), ["rdv.db"]);
    assert.deepEqual(B.decryptFile(v1, KEY), raw);
    assert.equal(B.hasSecret({ backupDir: dir }, "rdv-v1.db.enc"), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("clé fausse ou absente : refus propre, rien d'écrit", () => {
  const dir = tmp();
  try {
    for (const k of ["mauvaise", ""]) {
      const r = cli(["decrypt-backup", file, path.join(dir, "rdv.db")], { DATA_DIR: dir, BACKUP_KEY: k });
      assert.equal(r.code, 1); assert.doesNotMatch(r.err, /\bat \w/); assert.ok(!r.err.includes(secret));
    }
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test(".secret existant identique : accepté ; différent : refusé sans --force (rien d'écrit), accepté avec --force", () => {
  const dir = tmp();
  try {
    const out = path.join(dir, "rdv.db");
    fs.writeFileSync(path.join(dir, ".secret"), secret + "\n", { mode: 0o600 });
    let r = cli(["decrypt-backup", file, out], { DATA_DIR: dir, BACKUP_KEY: KEY });
    assert.equal(r.code, 0, r.err); assert.match(r.err, /identique/);
    fs.unlinkSync(out);
    fs.writeFileSync(path.join(dir, ".secret"), "autre-secret-local", { mode: 0o600 });
    r = cli(["decrypt-backup", file, out], { DATA_DIR: dir, BACKUP_KEY: KEY });
    assert.equal(r.code, 1); assert.match(r.err, /DIFFÉRENT/); assert.match(r.err, /--force/);
    assert.ok(!(r.out + r.err).includes(secret) && !r.err.includes("autre-secret-local"));
    assert.equal(fs.existsSync(out), false, "la base n'est pas restaurée si le secret est refusé");
    assert.equal(fs.readFileSync(path.join(dir, ".secret"), "utf8"), "autre-secret-local");
    r = cli(["decrypt-backup", file, out, "--force"], { DATA_DIR: dir, BACKUP_KEY: KEY });
    assert.equal(r.code, 0, r.err);
    assert.equal(fs.readFileSync(path.join(dir, ".secret"), "utf8"), secret);
    assert.deepEqual(fs.readdirSync(dir).sort(), [".secret", "rdv.db"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("APP_SECRET défini : .secret n'est ni créé ni écrasé, et c'est signalé", () => {
  const dir = tmp();
  try {
    const r = cli(["decrypt-backup", file, path.join(dir, "rdv.db")], { DATA_DIR: dir, BACKUP_KEY: KEY, APP_SECRET: "secret-d-environnement" });
    assert.equal(r.code, 0, r.err); assert.match(r.err, /APP_SECRET est défini et DIFFÈRE/);
    assert.deepEqual(fs.readdirSync(dir), ["rdv.db"]);
    assert.ok(!(r.out + r.err).includes("secret-d-environnement") && !(r.out + r.err).includes(secret));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("sauvegarde en clair : jamais le secret, avertissement complété ; secret_included faux", async () => {
  const dir = tmp();
  try {
    const r = cli(["backup"], { DATA_DIR: t.dir, BACKUP_DIR: dir, BACKUP_KEY: "" });
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /EN CLAIR/); assert.match(r.err, /NE CONTIENT PAS le secret/);
    const f = r.out.trim().split("\n").pop();
    assert.ok(f.endsWith(".db"));
    assert.ok(!fs.readFileSync(f).includes(Buffer.from(secret)), "le secret n'est pas dans le fichier en clair");
    assert.ok(!(r.out + r.err).includes(secret));
    assert.equal(B.hasSecret({ backupDir: dir }, path.basename(f)), false);
    // sauvegarde en clair seule dans le dossier : secret_included faux dans l'API
    const orig = t.app.cfg.backupDir; t.app.cfg.backupDir = dir;
    try { assert.equal((await t.api("GET", "/api/admin/update", undefined, S)).json.backup.secret_included, false); } finally { t.app.cfg.backupDir = orig; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fichier altéré ou tronqué : erreur propre", () => {
  const dir = tmp();
  try {
    const b = fs.readFileSync(file); b[b.length - 1] ^= 1;
    const bad = path.join(dir, "rdv-bad.db.enc"); fs.writeFileSync(bad, b);
    assert.throws(() => B.decryptFile(bad, KEY), /incorrecte|altéré/);
    fs.writeFileSync(bad, b.subarray(0, 30));
    assert.throws(() => B.decryptFile(bad, KEY), /Format inconnu/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
