"use strict";
// Correctifs serveur et CLI (audit 1.7.0) : sauvegarde/restauration, secrets illisibles, rappels, saisies, MCP, compression.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");
const B = require("../src/backup");

const CLI = path.join(__dirname, "..", "src", "cli.js");
const ctx = { actorType: "system" };
let t, S, monday, res, svc, seq = 0;
const post = (url, body, s = S) => t.api("POST", url, body, s);
const email = () => `fx${++seq}${Math.random().toString(36).slice(2, 6)}@example.org`;
const db = () => t.app.db;
const startAt = (hh, day = monday) => { const [h, m] = hh.split(":").map(Number); return U.zonedToUtc(+day.slice(0, 4), +day.slice(5, 7), +day.slice(8), h, m, "Europe/Paris"); };
const outbox = (to, kind) => db().prepare("SELECT * FROM outbox WHERE to_addr=?" + (kind ? " AND kind=?" : "")).all(...(kind ? [to, kind] : [to]));
/** Premier créneau libre des quatre prochaines semaines (chaque test réserve et libère ses propres créneaux). */
const freeStart = (n = 0) => t.app.slots.getSlots(svc, monday, 28, {})[n].start;
const mk = (extra = {}, opts = { notify: false }) => t.app.bookings.create(ctx, { serviceId: svc.id, start: freeStart(), name: "Client Test", email: email(), ...extra }, opts).booking;
async function pub(body) {
  const cfg = (await t.api("GET", "/api/public/config")).json;
  return t.api("POST", "/api/public/bookings", { slug: svc.slug, name: "Client Test", email: email(), ticket: cfg.ticket, ...body });
}
function cli(args, env = {}, input) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, LOG_REQUESTS: "false", ...env }, encoding: "utf8", input });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const counts = (file) => {
  const d = new DatabaseSync(file, { readOnly: true });
  try { const o = {}; for (const r of d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) o[r.name] = d.prepare(`SELECT COUNT(*) c FROM "${r.name}"`).get().c; return o; } finally { d.close(); }
};

test.before(async () => {
  t = await boot();
  S = await t.session();
  monday = nextWeekday(1, 4);
  await t.api("PUT", "/api/admin/settings", { booking_rate_per_hour: 1000, max_open_per_email: 100, waitlist_enabled: true }, S);
  res = (await post("/api/admin/resources", { name: "Cabinet", availability: [{ weekday: 1, start: "09:00", end: "12:00" }] })).json;
  svc = (await post("/api/admin/services", { name: "Séance", duration_min: 60, questions: [{ id: "q1", label: "Motif", type: "select", options: ["Bilan", "Suivi"] }] })).json;
});
test.after(async () => { await t.stop(); });

/* ---------- B1 : CLI, sauvegarde et restauration ---------- */
test("B1 : backup puis decrypt-backup donnent les mêmes comptages, sans ouvrir la base de la cible", async () => {
  mk(); mk({ start: freeStart(1) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdv-cli-"));
  try {
    const bdir = path.join(dir, "bk");
    const env = { DATA_DIR: t.dir, BACKUP_DIR: bdir, BACKUP_KEY: "cle-de-test-solide" };
    const b = cli(["backup"], env);
    assert.equal(b.code, 0, b.err);
    const file = b.out.trim().split("\n").pop();
    assert.match(path.basename(file), /^rdv-\d{8}T\d{9}Z\.db\.enc$/, "horodatage à la milliseconde");
    assert.equal(b.err.includes("EN CLAIR"), false);
    // restauration vers un DATA_DIR neuf : la CLI ne doit pas construire l'application (pas de rdv.db créé par ailleurs)
    const target = path.join(dir, "data");
    fs.mkdirSync(target);
    const out = path.join(target, "rdv.db");
    fs.writeFileSync(out + "-wal", "x"); fs.writeFileSync(out + "-shm", "x");
    const r = cli(["decrypt-backup", file, out], { DATA_DIR: target, BACKUP_KEY: "cle-de-test-solide" });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fs.readdirSync(target).sort(), [".secret", "rdv.db"], "-wal/-shm supprimés, .secret restauré, aucun fichier temporaire");
    db().exec("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.deepEqual(counts(out), counts(path.join(t.dir, "rdv.db")));
    assert.ok(counts(out).bookings >= 2 && counts(out).users === 1);
    assert.equal(new DatabaseSync(out, { readOnly: true }).prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    // refus d'écraser sans --force ; avec --force, remplacement
    const again = cli(["decrypt-backup", file, out], { DATA_DIR: target, BACKUP_KEY: "cle-de-test-solide" });
    assert.equal(again.code, 1); assert.match(again.err, /--force/);
    assert.equal(cli(["decrypt-backup", file, out, "--force"], { DATA_DIR: target, BACKUP_KEY: "cle-de-test-solide" }).code, 0);
    // clé absente / fausse : message clair, pas de trace de pile
    const nokey = cli(["decrypt-backup", file, path.join(dir, "x.db")], { DATA_DIR: target, BACKUP_KEY: "" });
    assert.equal(nokey.code, 1); assert.match(nokey.err, /BACKUP_KEY absent/); assert.doesNotMatch(nokey.err, /\bat \w/);
    const bad = cli(["decrypt-backup", file, path.join(dir, "x.db")], { DATA_DIR: target, BACKUP_KEY: "mauvaise" });
    assert.equal(bad.code, 1); assert.match(bad.err, /incorrecte/); assert.doesNotMatch(bad.err, /\bat \w/);
    assert.equal(fs.existsSync(path.join(dir, "x.db")), false);
    assert.equal(cli(["decrypt-backup", path.join(dir, "absent.enc"), path.join(dir, "x.db")], { BACKUP_KEY: "k" }).code, 1);
    // sans BACKUP_KEY : avertissement explicite
    const plain = cli(["backup"], { DATA_DIR: t.dir, BACKUP_DIR: path.join(dir, "bk2"), BACKUP_KEY: "" });
    assert.equal(plain.code, 0); assert.match(plain.err, /BACKUP_KEY n'est pas défini/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/* ---------- M4 : sauvegardes ---------- */
test("M4 : noms uniques à la milliseconde, rotation par type, sauvegarde si la dernière a plus de 24 h", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdv-bk-"));
  try {
    const app = { db: db(), cfg: { backupDir: dir, backupKey: "", backupKeep: 2 } };
    assert.equal(B.lastBackup(app.cfg), null);
    const names = new Set(Array.from({ length: 5 }, () => path.basename(B.backup(app))));
    assert.equal(names.size, 5, "aucun écrasement, même dans la même milliseconde");
    fs.writeFileSync(path.join(dir, "rdv-20200101T000000000Z.db.enc"), "x"); // une sauvegarde chiffrée plus ancienne
    B.backup(app);
    const left = fs.readdirSync(dir);
    assert.equal(left.filter((f) => f.endsWith(".db") ).length, 2, "N sauvegardes en clair conservées");
    assert.ok(left.includes("rdv-20200101T000000000Z.db.enc"), "la rotation ne touche pas les .db.enc");
    assert.equal(left.some((f) => f.startsWith(".tmp-")), false);
    // due : fraîche = rien ; ancienne = sauvegarde
    assert.equal(B.backupIfDue(app), null);
    for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), new Date(Date.now() - 30 * 3600000), new Date(Date.now() - 30 * 3600000));
    const f = B.backupIfDue(app);
    assert.ok(f && fs.existsSync(f));
    const last = B.lastBackup(app.cfg);
    assert.equal(last.encrypted, false); assert.ok(Date.now() - last.at < 60000);
    // exposé par l'API (À propos)
    const orig = t.app.cfg.backupDir; t.app.cfg.backupDir = dir;
    const u = await t.api("GET", "/api/admin/update", undefined, S);
    t.app.cfg.backupDir = orig;
    assert.equal(u.status, 200); assert.equal(u.json.backup.last.name, last.name);
    assert.equal(typeof u.json.backup.auto, "boolean");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("M4 : sauvegarde automatique au démarrage si aucune récente", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdv-boot-"));
  const t2 = await boot({ BACKUP_AUTO: "true", BACKUP_DIR: path.join(dir, "b") });
  try {
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(fs.readdirSync(path.join(dir, "b")).filter((f) => /^rdv-.*\.db$/.test(f)).length, 1);
  } finally { await t2.stop(); fs.rmSync(dir, { recursive: true, force: true }); process.env.BACKUP_AUTO = "false"; delete process.env.BACKUP_DIR; }
});

/* ---------- B2 : secrets illisibles ---------- */
test("B2 : secret applicatif différent : pas de 500, message « ressaisissez-le », /healthz en erreur", async () => {
  let r = await t.api("PUT", "/api/admin/smtp", { host: "smtp.example.org", port: 587, secure: "starttls", user: "u", password: "motdepasse", from: "rdv@example.org" }, S);
  assert.equal(r.status, 200);
  assert.equal((await t.api("GET", "/healthz")).status, 200);
  const good = t.app.cfg.secret;
  t.app.cfg.secret = "un-autre-secret-applicatif";
  try {
    r = await t.api("GET", "/api/public/config"); assert.equal(r.status, 200); assert.equal(r.json.email, false);
    r = await t.api("GET", "/api/admin/me", undefined, S); assert.equal(r.status, 200);
    r = await t.api("GET", "/api/admin/smtp", undefined, S);
    assert.equal(r.status, 200); assert.equal(r.json.secret_unreadable, true); assert.match(r.json.message, /illisible, ressaisissez-le/i); assert.equal(r.json.has_password, false);
    r = await t.api("GET", "/api/admin/settings", undefined, S); assert.equal(r.status, 200); assert.deepEqual(r.json.env.unreadable_secrets, ["smtp"]);
    r = await t.api("GET", "/api/admin/outbox", undefined, S); assert.equal(r.status, 200);
    r = await t.api("GET", "/healthz"); assert.equal(r.status, 503); assert.equal(r.json.ok, false); assert.ok(!JSON.stringify(r.json).includes("smtp"));
    // connexion 2FA avec un secret TOTP illisible : échec propre et compréhensible
    db().prepare("UPDATE users SET totp_enabled=1, totp_secret=? WHERE id=1").run(U.encrypt("autre-origine", "JBSWY3DPEHPK3PXP"));
    r = await post("/api/admin/login", { email: "owner@example.org", password: "Un-mot-de-passe-solide-42", totp: "123456" }, {});
    assert.equal(r.status, 401); assert.match(r.json.error, /illisible/); assert.match(r.json.error, /reset-totp/);
    // ressaisie du mot de passe SMTP : rétabli
    r = await t.api("PUT", "/api/admin/smtp", { host: "smtp.example.org", port: 587, secure: "starttls", user: "u", from: "rdv@example.org" }, S);
    assert.equal(r.status, 400, "un mot de passe illisible n'est jamais conservé");
    r = await t.api("PUT", "/api/admin/smtp", { host: "smtp.example.org", port: 587, secure: "starttls", user: "u", password: "neuf", from: "rdv@example.org" }, S);
    assert.equal(r.status, 200); assert.equal(r.json.secret_unreadable, undefined); assert.equal(r.json.has_password, true);
  } finally {
    t.app.cfg.secret = good;
    db().prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=1").run();
    await t.api("DELETE", "/api/admin/smtp", undefined, S);
  }
  assert.equal((await t.api("GET", "/healthz")).status, 200);
});

/* ---------- M1 : rappel et réservation tardive ---------- */
test("M1 : aucun rappel juste après une réservation tardive ni après un déplacement tardif", () => {
  db().prepare("DELETE FROM outbox").run();
  const inH = (h) => Math.ceil((Date.now() + h * 3600000) / 60000) * 60000;
  const late = t.app.bookings.create(ctx, { serviceId: svc.id, start: inH(20), name: "Tardif", email: "tardif@example.org" }, { force: true, notify: false }).booking;
  const early = t.app.bookings.create(ctx, { serviceId: svc.id, start: inH(26), name: "Tôt", email: "tot@example.org" }, { force: true, notify: false }).booking;
  t.app.mail.reminders();
  assert.equal(outbox("tardif@example.org", "reminder").length, 0, "réservé 20 h avant : pas de rappel 24 h");
  assert.equal(outbox("tot@example.org", "reminder").length, 0, "26 h avant : pas encore dû");
  // une heure plus tard, la réservation « tôt » franchit la fenêtre de 24 h alors qu'elle a été faite avant : rappel dû
  db().prepare("UPDATE bookings SET created_at=?, updated_at=? WHERE id=?").run(Date.now() - 3600000, Date.now() - 3600000, early.id);
  db().prepare("UPDATE bookings SET start_ts=?, end_ts=?, block_start=?, block_end=? WHERE id=?").run(inH(23), inH(24), inH(23), inH(24), early.id);
  t.app.mail.reminders();
  assert.equal(outbox("tot@example.org", "reminder").length, 1);
  // déplacement tardif : reminders_sent vidé, mais le client vient d'être prévenu du nouveau créneau
  const moved = t.app.bookings.create(ctx, { serviceId: svc.id, start: inH(72), name: "Déplacé", email: "depl@example.org" }, { force: true, notify: false }).booking;
  db().prepare("UPDATE bookings SET created_at=? WHERE id=?").run(Date.now() - 5 * 24 * 3600000, moved.id);
  t.app.bookings.move(ctx, moved.id, inH(10), { force: true, notify: false });
  t.app.mail.reminders();
  assert.equal(outbox("depl@example.org", "reminder").length, 0);
  db().prepare("UPDATE bookings SET status='cancelled' WHERE email IN ('tardif@example.org','tot@example.org','depl@example.org')").run();
  void late;
});

/* ---------- m2, m3, m20 : saisies ---------- */
test("m2 : 400 explicite (nom, téléphone, notes trop longs) et 413 propre", async () => {
  let r = await pub({ start: freeStart(), name: "x".repeat(121) });
  assert.equal(r.status, 400); assert.match(r.json.error, /Nom trop long/);
  r = await pub({ start: freeStart(), phone: "1".repeat(31) });
  assert.equal(r.status, 400); assert.match(r.json.error, /téléphone trop long/);
  const cfg0 = (await t.api("GET", "/api/public/config")).json;
  r = await t.api("POST", "/api/public/bookings", { slug: svc.slug, start: freeStart(), name: "Client Test", email: email(), notes: "n".repeat(2001), ticket: cfg0.ticket }, { headers: { "x-lang": "en" } });
  assert.equal(r.status, 400); assert.match(r.json.error, /Message too long/);
  const cfg = (await t.api("GET", "/api/public/config")).json;
  const big = await fetch(t.base + "/api/public/bookings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: svc.slug, notes: "z".repeat(3 * 1024 * 1024), ticket: cfg.ticket }) });
  assert.equal(big.status, 413);
  assert.equal((await t.api("GET", "/healthz")).status, 200);
});

test("m3 : contrôles bidirectionnels retirés ; m20 : e-mail à partie locale non ASCII refusé", async () => {
  assert.equal(U.clean("Jean \u202eevil\u2066\u200f Dupont"), "Jean evil Dupont");
  const r = await pub({ start: freeStart(), name: "Ana\u202eLyse" });
  assert.equal(r.status, 201); assert.equal(r.json.booking.name, "AnaLyse");
  db().prepare("UPDATE bookings SET status='cancelled' WHERE ref=?").run(r.json.ref);
  const e = await pub({ start: freeStart(), email: "zoé@exemple.fr" });
  assert.equal(e.status, 400); assert.match(e.json.error, /accentués/);
  assert.equal(db().prepare("SELECT COUNT(*) c FROM outbox WHERE to_addr LIKE 'zo%'").get().c, 0);
  const idn = await pub({ start: freeStart(), email: "zoe@exemple-é.fr" });
  assert.equal(idn.status, 201); assert.equal(idn.json.booking.email, "zoe@xn--exemple--i1a.fr");
  db().prepare("UPDATE bookings SET status='cancelled' WHERE ref=?").run(idn.json.ref);
});

test("m9 : réponse de type liste validée contre les options", async () => {
  let r = await pub({ start: freeStart(), answers: { q1: "ZZZ" } });
  assert.equal(r.status, 400); assert.match(r.json.error, /Motif/);
  r = await pub({ start: freeStart(), answers: { q1: "Bilan" } });
  assert.equal(r.status, 201);
  db().prepare("UPDATE bookings SET status='cancelled' WHERE ref=?").run(r.json.ref);
});

test("m4 : indisponibilité sur un agenda inexistant = 400, pas 500", async () => {
  const now = Date.now();
  let r = await post("/api/admin/exceptions", { start: now + 864e5 * 40, end: now + 864e5 * 40 + 3600000, resource_id: 99999 });
  assert.equal(r.status, 400);
  r = await post("/api/admin/exceptions", { start: now + 864e5 * 40, end: now + 864e5 * 40 + 3600000, resource_id: res.id });
  assert.equal(r.status, 201);
  await t.api("DELETE", "/api/admin/exceptions/" + r.json.id, undefined, S);
});

/* ---------- m5, m6 : API publique ---------- */
test("m5 : un rendez-vous passé ne peut ni être annulé ni déplacé par le client ; m6 : déplacer vers le même créneau = no-op", async () => {
  const s0 = freeStart(), s1 = freeStart(2);
  const r = await pub({ start: s0 });
  assert.equal(r.status, 201);
  const tok = r.json.token, id = db().prepare("SELECT id FROM bookings WHERE ref=?").get(r.json.ref).id;
  // m6
  const mailsBefore = db().prepare("SELECT COUNT(*) c FROM outbox").get().c, seqBefore = db().prepare("SELECT seq FROM bookings WHERE id=?").get(id).seq;
  let m = await t.api("POST", `/api/public/bookings/${tok}/move`, { start: s0 });
  assert.equal(m.status, 200);
  assert.equal(db().prepare("SELECT COUNT(*) c FROM outbox").get().c, mailsBefore, "aucun courriel");
  assert.equal(db().prepare("SELECT seq FROM bookings WHERE id=?").get(id).seq, seqBefore, "séquence inchangée");
  // un vrai déplacement reste possible
  m = await t.api("POST", `/api/public/bookings/${tok}/move`, { start: s1 });
  assert.equal(m.status, 200); assert.equal(m.json.booking.start, s1);
  // m5
  const past = Date.now() - 3600000;
  db().prepare("UPDATE bookings SET start_ts=?, end_ts=?, block_start=?, block_end=? WHERE id=?").run(past, past + 3600000, past, past + 3600000, id);
  m = await t.api("POST", `/api/public/bookings/${tok}/move`, { start: s0 });
  assert.equal(m.status, 409); assert.match(m.json.error, /passé/);
  m = await t.api("POST", `/api/public/bookings/${tok}/cancel`, {});
  assert.equal(m.status, 409);
  assert.equal(db().prepare("SELECT status FROM bookings WHERE id=?").get(id).status, "confirmed");
  db().prepare("UPDATE bookings SET status='done' WHERE id=?").run(id);
});

/* ---------- m8, m19 : courriels ---------- */
test("m8 : même fuseau affiché en français et en anglais", () => {
  const fr = mk({ lang: "fr" }), en = mk({ lang: "en", start: freeStart(1) });
  const a = t.app.mail.compose("confirmation", fr).text, b = t.app.mail.compose("confirmation", en).text;
  assert.match(a, /\bCET\b/); assert.match(b, /\bCET\b/);
  assert.doesNotMatch(a + b, /UTC\+/);
  db().prepare("UPDATE bookings SET status='cancelled' WHERE id IN (?,?)").run(fr.id, en.id);
});

test("m10 : liste d'attente refusée pour une date passée ou un jour non complet ; m19 : heure dans l'offre", async () => {
  const day = nextWeekday(1, 18);
  const join = async (date, extra = {}) => { const c = (await t.api("GET", "/api/public/config")).json; t.app.limiter.clear("wl:ip:127.0.0.1"); t.app.limiter.clear("wl:ip:::1"); return t.api("POST", "/api/public/waitlist", { slug: svc.slug, date, name: "Attente", email: email(), ticket: c.ticket, ...extra }); };
  let r = await join("2020-01-06"); assert.equal(r.status, 400); assert.match(r.json.error, /passée/);
  r = await join(day); assert.equal(r.status, 400); assert.match(r.json.error, /jour complet/);
  // jour complet
  const fill = []; for (let f = t.app.slots.getSlots(svc, day, 1, {}); f.length; f = t.app.slots.getSlots(svc, day, 1, {})) fill.push(mk({ start: f[0].start }));
  assert.ok(fill.length >= 1);
  const w = email(); r = await join(day, { email: w }); assert.equal(r.status, 201);
  await t.api("PUT", "/api/admin/settings", { waitlist_mode: "first" }, S);
  t.app.bookings.cancel(ctx, fill[0].id, "", { notify: false });
  const m = outbox(w, "waitlist").find((x) => /libéré|libre|place/i.test(x.subject + x.body) && x.id !== outbox(w, "waitlist")[0].id) || outbox(w, "waitlist").pop();
  const hhmm = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(fill[0].start));
  assert.match(m.body, new RegExp(" à " + hhmm), m.body);
  for (const b of fill) db().prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(b.id);
  await t.api("PUT", "/api/admin/settings", { waitlist_mode: "all" }, S);
});

/* ---------- m12 : MCP ---------- */
test("m12 : version MCP lue dans package.json, ressources et statistiques filtrées par la portée du jeton", async () => {
  const other = (await post("/api/admin/services", { name: "Autre", duration_min: 30 })).json;
  const res2 = (await post("/api/admin/resources", { name: "Autre salle", availability: [{ weekday: 2, start: "09:00", end: "10:00" }] })).json;
  assert.equal((await t.api("PATCH", "/api/admin/services/" + other.id, { resource_ids: [res2.id] }, S)).status, 200);
  const lim = (await post("/api/admin/tokens", { name: "lim", scopes: ["read"], service_ids: [other.id] })).json.token;
  const all = (await post("/api/admin/tokens", { name: "all", scopes: ["read"] })).json.token;
  const rpc = async (token, method, params) => (await t.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, { token })).json.result;
  assert.equal((await rpc(all, "initialize", {})).serverInfo.version, require("../package.json").version);
  const tool = async (token, name, args = {}) => JSON.parse((await rpc(token, "tools/call", { name, arguments: args })).content[0].text);
  const names = (await tool(lim, "list_resources")).map((r) => r.name);
  assert.ok(!names.includes("Cabinet"), JSON.stringify(names));
  assert.ok((await tool(all, "list_resources")).some((r) => r.name === "Cabinet"));
  const from = Date.now() - 365 * 864e5, to = Date.now() + 365 * 864e5;
  assert.equal((await tool(lim, "stats", { from, to })).total, 0);
  assert.ok((await tool(all, "stats", { from, to })).total > 0);
});

/* ---------- courriels HTML (accessibilité) ---------- */
test("courriels HTML : logo décoratif, titre de niveau 1, texte secondaire foncé, liens assombris si couleur claire", () => {
  const E = require("../src/emailtpl");
  const render = (layout, color) => E.render({ subject: "Sujet", body: "Bonjour\n\n{{details}}" }, {}, { layout, lang: "fr", brand: "Cabinet Test", color, logoUrl: "https://example.org/logo.png", footer: "", detailRows: [["Date", "demain"]], actions: [{ label: "Annuler", url: "https://example.org/x" }, { label: "Déplacer", url: "https://example.org/y" }] }).html;
  for (const layout of E.LAYOUTS) {
    const h = render(layout, "#ffd24d");
    assert.match(h, /alt=""/); assert.match(h, /<h1 [^>]*>Cabinet Test<\/h1>/); assert.doesNotMatch(h, /#6b7280/);
    for (const [, c] of h.matchAll(/<a [^>]*style="[^"]*?[^-]color:(#[0-9a-f]{6})/g)) assert.notEqual(c, "#ffd24d", "pas de texte jaune clair sur fond blanc");
  }
  const lum = (c) => { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0); };
  for (const col of ["#ffd24d", "#ffffff", "#2f6b4f", "#00ff00"]) assert.ok(1.05 / (lum(E.ink(col)) + 0.05) >= 4.5, col);
});

/* ---------- compression et cache ---------- */
test("ressources statiques : gzip/brotli avec Vary, ETag, cache long pour ?v= ; JSON volumineux compressé ; /api/i18n en 304", async () => {
  const get = (p, h = {}) => fetch(t.base + p, { headers: h, redirect: "manual" });
  const html = await (await get("/book")).text();
  const ref = /\/static\/(app\.css\?v=[0-9a-f]{10})/.exec(html);
  assert.ok(ref, "les pages HTML référencent app.css avec une empreinte");
  let r = await get("/static/" + ref[1], { "accept-encoding": "br, gzip" });
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-encoding"), "br"); assert.match(r.headers.get("vary"), /accept-encoding/i);
  assert.equal(r.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const raw = fs.readFileSync(path.join(__dirname, "..", "public", "app.css"), "utf8");
  assert.ok(+r.headers.get("content-length") < Buffer.byteLength(raw) / 2, "réellement compressé");
  assert.equal(await r.text(), raw); // fetch décompresse de lui-même
  const etag = r.headers.get("etag");
  r = await get("/static/app.css?v=" + ref[1].slice(-10), { "accept-encoding": "br", "if-none-match": etag });
  assert.equal(r.status, 304);
  r = await get("/static/app.css", { "accept-encoding": "gzip" });
  assert.equal(r.headers.get("content-encoding"), "gzip"); assert.equal(r.headers.get("cache-control"), "no-cache");
  assert.notEqual(r.headers.get("etag"), etag, "ETag distinct par encodage");
  assert.equal(await r.text(), raw);
  r = await get("/static/app.css?v=0000000000", { "accept-encoding": "identity" });
  assert.equal(r.headers.get("content-encoding"), null); assert.equal(r.headers.get("cache-control"), "no-cache", "empreinte inconnue : pas de cache long");
  assert.equal((await r.text()), raw);
  // JSON volumineux
  r = await get("/api/i18n?lang=fr", { "accept-encoding": "gzip" });
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-encoding"), "gzip"); assert.match(r.headers.get("vary"), /accept-encoding/i);
  assert.ok((await r.json()).messages);
  const et = r.headers.get("etag");
  r = await get("/api/i18n?lang=fr", { "accept-encoding": "gzip", "if-none-match": et });
  assert.equal(r.status, 304);
  r = await get("/api/i18n?lang=en", { "if-none-match": et });
  assert.equal(r.status, 200, "autre langue : autre contenu");
  // pas de compression du jeton CSRF
  r = await get("/api/admin/me", { "accept-encoding": "gzip", cookie: S.cookie });
  assert.equal(r.headers.get("content-encoding"), null);
});
