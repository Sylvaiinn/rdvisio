"use strict";
// Durcissement sécurité (audit 1.8.0) : CS-01 à CS-20.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

const PW = "Un-mot-de-passe-solide-42";
const ROOT = path.join(__dirname, "..");
let t, S, A, B, resId, tokLimited, tokWide, seq = 0;
const email = () => `c${++seq}-${Date.now().toString(36)}@example.org`;
const day = nextWeekday(3);
const slotOf = async (svc, i = 0) => (await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${day}&days=1`)).json.slots[i];
const ip = (x) => ({ headers: { "x-forwarded-for": x } });
const mkToken = async (body) => (await t.api("POST", "/api/admin/tokens", body, S)).json.token;

test.before(async () => {
  process.env.TRUST_PROXY = "1";
  t = await boot({ TRUST_PROXY: "1" });
  S = await t.session();
  const r = await t.api("POST", "/api/admin/resources", { name: "Cabinet", availability: [1, 2, 3, 4, 5].map((d) => ({ weekday: d, start: "09:00", end: "17:00" })) }, S);
  resId = r.json.id;
  A = (await t.api("POST", "/api/admin/services", { name: "Service A", duration_min: 30, resource_ids: [resId] }, S)).json;
  B = (await t.api("POST", "/api/admin/services", { name: "Service B secret", duration_min: 30, resource_ids: [resId] }, S)).json;
  tokLimited = await mkToken({ name: "limité A", scopes: ["read", "write"], service_ids: [A.id] });
  tokWide = await mkToken({ name: "large", scopes: ["read", "write"] });
});
test.after(async () => { delete process.env.TRUST_PROXY; await t.stop(); });

/* ---------- CS-01 : service de mise à jour de l'hôte ---------- */
test("CS-01 : le script d'hôte ne suit aucun lien symbolique du dossier d'échange", (ctx) => {
  const need = ["bash", "python3", "curl"].filter((b) => spawnSync("sh", ["-c", `command -v ${b}`]).status !== 0);
  if (need.length) return ctx.skip("outils absents : " + need.join(", "));
  const T = fs.mkdtempSync(path.join(os.tmpdir(), "rdv-upd-"));
  try {
    const x = path.join(T, "xchg"); fs.mkdirSync(x); fs.mkdirSync(path.join(T, "compose"));
    const victim = (n) => { const f = path.join(T, n); fs.writeFileSync(f, "secret\n", { mode: 0o600 }); return f; };
    const v1 = victim("victim1.txt"), v2 = victim("victim2.txt"), v3 = victim("victim3.txt");
    fs.symlinkSync(v1, path.join(x, "status.json.tmp"));   // ancien point d'attaque : fichier temporaire prévisible
    fs.symlinkSync(v2, path.join(x, ".latest"));           // ancien point d'attaque : fichier intermédiaire
    fs.symlinkSync(v3, path.join(x, "status.json"));       // cible finale détournée
    fs.writeFileSync(path.join(x, "request.json"), JSON.stringify({ version: "9.9.9" }));
    const run = () => spawnSync("bash", [path.join(ROOT, "scripts/updater/rdvisio-updater.sh")], { encoding: "utf8", timeout: 60000,
      env: { ...process.env, RDVISIO_UPDATER_CONF: "/dev/null", COMPOSE_DIR: path.join(T, "compose"), EXCHANGE_DIR: x, DOCKER: "/bin/false", GITHUB_API: "http://127.0.0.1:9", LOCK: path.join(T, "lock") } });
    run();
    for (const v of [v1, v2, v3]) { assert.equal(fs.readFileSync(v, "utf8"), "secret\n", "cible intacte"); assert.equal(fs.statSync(v).mode & 0o777, 0o600, "droits intacts"); }
    const st = path.join(x, "status.json");
    assert.ok(!fs.lstatSync(st).isSymbolicLink() && fs.lstatSync(st).isFile(), "status.json remplacé par un vrai fichier");
    assert.equal(JSON.parse(fs.readFileSync(st, "utf8")).state, "failed");
    assert.equal(fs.statSync(st).mode & 0o777, 0o644);
    assert.deepEqual(fs.readdirSync(x).filter((n) => n.endsWith(".tmp") && n.startsWith(".status-")), [], "aucun temporaire laissé");
    // la demande elle-même est un lien : jamais lue, jamais suivie
    const real = path.join(T, "real-request.json"); fs.writeFileSync(real, JSON.stringify({ version: "9.9.9" }));
    fs.rmSync(st); fs.symlinkSync(real, path.join(x, "request.json"));
    run();
    assert.ok(!fs.existsSync(path.join(x, "request.json")) || !fs.lstatSync(path.join(x, "request.json")).isSymbolicLink(), "lien retiré");
    assert.ok(fs.existsSync(real), "la cible du lien n'est pas touchée");
    assert.ok(!fs.existsSync(st), "aucune exécution pour une demande en lien symbolique");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

/* ---------- CS-02 / CS-03 : jetons limités par service ---------- */
test("CS-02 : l'objet « service » du corps n'est jamais pris tel quel (REST)", async () => {
  const sl = await slotOf(A);
  const full = (await t.api("GET", "/api/admin/services", undefined, { token: tokWide })).json.items.find((s) => s.id === B.id);
  let r = await t.api("POST", "/api/admin/bookings", { serviceId: B.id, start: sl.start, name: "Pirate", email: email(), notify: false }, { token: tokLimited });
  assert.equal(r.status, 404);
  r = await t.api("POST", "/api/admin/bookings", { serviceId: A.id, service: full, start: sl.start, name: "Pirate", email: email(), notify: false }, { token: tokLimited });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.booking.service.id, A.id);
  assert.equal(r.json.booking.service.name, "Service A");
  // appel interne : la restriction est aussi appliquée par create() lui-même
  assert.throws(() => t.app.bookings.create({ actorType: "token" }, { serviceId: B.id, start: sl.start, name: "Zoé", email: email() }, { notify: false, allowedServices: [A.id] }), (e) => e.status === 404);
});

test("CS-02 : idem par MCP (service injecté ignoré, service interdit refusé)", async () => {
  const sl = await slotOf(A, 1);
  const call = (args) => t.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_booking", arguments: args } }, { token: tokLimited });
  let r = await call({ serviceId: A.id, service: { id: B.id, name: "Service B secret", active: 1, duration_min: 5, capacity: 99, max_seats: 99, questions: "[]" }, start: sl.start, name: "Pirate", email: email() });
  assert.ok(!r.json.result.isError, r.text);
  assert.equal(JSON.parse(r.json.result.content[0].text).service.name, "Service A");
  r = await call({ serviceId: B.id, start: sl.start, name: "Pirate", email: email() });
  assert.equal(r.json.result.isError, true);
});

test("CS-03 : un jeton limité ne voit que son périmètre (tableau de bord, services, agendas, créneaux)", async () => {
  const slB = await slotOf(B, 2);
  const secret = email();
  const b = await t.api("POST", "/api/admin/bookings", { serviceId: B.id, start: slB.start, name: "Client de B", email: secret, notify: false }, { token: tokWide });
  assert.equal(b.status, 201, b.text);
  const dash = await t.api("GET", "/api/admin/dashboard", undefined, { token: tokLimited });
  assert.equal(dash.status, 200);
  assert.ok(!dash.text.includes(secret) && !dash.text.includes("Client de B"), "aucune donnée du service B");
  assert.ok((await t.api("GET", "/api/admin/dashboard", undefined, { token: tokWide })).text.includes(secret));
  const svc = (await t.api("GET", "/api/admin/services", undefined, { token: tokLimited })).json.items;
  assert.deepEqual(svc.map((s) => s.id), [A.id]);
  assert.equal((await t.api("GET", "/api/admin/resources", undefined, { token: tokLimited })).status, 200);
  assert.equal((await t.api("GET", `/api/admin/slots?serviceId=${B.id}&from=${day}`, undefined, { token: tokLimited })).status, 404);
  assert.equal((await t.api("GET", `/api/admin/slots?serviceId=${A.id}&from=${day}`, undefined, { token: tokLimited })).status, 200);
  for (const [m, u] of [["GET", "/api/admin/exceptions"], ["GET", "/api/admin/closures"], ["GET", "/api/admin/payment"], ["GET", "/api/admin/templates"]]) {
    assert.equal((await t.api(m, u, undefined, { token: tokLimited })).status, 403, u);
  }
});

test("CS-03 : exceptions et balayage de la liste d'attente refusés à un jeton limité (comme le MCP)", async () => {
  const ex = { start: Date.now() + 864e5, end: Date.now() + 2 * 864e5, reason: "x" };
  assert.equal((await t.api("POST", "/api/admin/exceptions", ex, { token: tokLimited })).status, 403);
  assert.equal((await t.api("POST", "/api/admin/exceptions", { ...ex, resource_id: resId }, { token: tokLimited })).status, 403);
  assert.equal((await t.api("POST", "/api/admin/waitlist/sweep", {}, { token: tokLimited })).status, 403);
  const ok = await t.api("POST", "/api/admin/exceptions", ex, { token: tokWide });
  assert.equal(ok.status, 201);
  assert.equal((await t.api("DELETE", `/api/admin/exceptions/${ok.json.id}`, undefined, { token: tokLimited })).status, 403);
  assert.equal((await t.api("DELETE", `/api/admin/exceptions/${ok.json.id}`, undefined, { token: tokWide })).status, 200);
});

/* ---------- droits du personnel ---------- */
test("staff : plus d'export CSV des clients ni d'indisponibilité globale ; l'agenda d'une ressource reste possible", async () => {
  t.app.db.prepare("INSERT INTO users(email,name,role,pw_hash,created_at) VALUES(?,?,?,?,?)").run("staff@example.org", "Staff", "staff", U.hashPassword(PW), Date.now());
  const l = await t.api("POST", "/api/admin/login", { email: "staff@example.org", password: PW });
  const ST = { cookie: l.headers.get("set-cookie").split(";")[0], csrf: l.json.csrf };
  assert.equal((await t.api("GET", "/api/admin/bookings/export", undefined, ST)).status, 403);
  assert.equal((await t.api("GET", "/api/admin/bookings/export", undefined, S)).status, 200);
  const ex = { start: Date.now() + 864e5, end: Date.now() + 2 * 864e5, reason: "x" };
  assert.equal((await t.api("POST", "/api/admin/exceptions", ex, ST)).status, 403);
  const g = await t.api("POST", "/api/admin/exceptions", ex, S);
  assert.equal(g.status, 201);
  assert.equal((await t.api("DELETE", `/api/admin/exceptions/${g.json.id}`, undefined, ST)).status, 403);
  assert.equal((await t.api("DELETE", `/api/admin/exceptions/${g.json.id}`, undefined, S)).status, 200);
  const own = await t.api("POST", "/api/admin/exceptions", { ...ex, resource_id: resId }, ST);
  assert.equal(own.status, 201);
  assert.equal((await t.api("DELETE", `/api/admin/exceptions/${own.json.id}`, undefined, ST)).status, 200);
});

/* ---------- CS-04 ---------- */
test("CS-04 : SETUP_TOKEN exigé à la création du propriétaire quand il est défini", async () => {
  process.env.SETUP_TOKEN = "amorcage-secret-123";
  const t2 = await boot({ SETUP_TOKEN: "amorcage-secret-123" });
  delete process.env.SETUP_TOKEN;
  try {
    assert.equal((await t2.api("GET", "/api/public/config")).json.setup_token_required, true);
    const body = { email: "o@example.org", name: "Proprio", password: PW };
    assert.equal((await t2.api("POST", "/api/admin/setup", body)).status, 403);
    assert.equal((await t2.api("POST", "/api/admin/setup", { ...body, setup_token: "faux" })).status, 403);
    assert.equal(Number(t2.app.db.prepare("SELECT COUNT(*) c FROM users").get().c), 0, "aucun compte créé sans le code");
    assert.equal((await t2.api("POST", "/api/admin/setup", { ...body, setup_token: "amorcage-secret-123" })).status, 201);
  } finally { await t2.stop(); }
  // sans variable : comportement inchangé
  const t3 = await boot({ SETUP_TOKEN: "" });
  try {
    assert.equal((await t3.api("GET", "/api/public/config")).json.setup_token_required, false);
    assert.equal((await t3.api("POST", "/api/admin/setup", { email: "o@example.org", name: "Proprio", password: PW })).status, 201);
  } finally { await t3.stop(); }
});

/* ---------- CS-05 ---------- */
test("CS-05 : les secrets du chemin sont masqués dans le journal d'accès", () => {
  const { logPath } = require("../src/http");
  const tok = "VGSvy0AyRPRlm2ATsrBLscHrA60wu_J9";
  for (const [p, want] of [
    [`/api/public/bookings/${tok}`, "/api/public/bookings/***"], [`/api/public/bookings/${tok}/erase`, "/api/public/bookings/***/erase"],
    [`/booking/${tok}`, "/booking/***"], [`/booking/${tok}/ics`, "/booking/***/ics"], [`/waitlist/${tok}`, "/waitlist/***"],
    [`/api/public/waitlist/${tok}/unsubscribe`, "/api/public/waitlist/***/unsubscribe"], [`/ical/${tok}.ics`, "/ical/***"],
    ["/api/public/bookings", "/api/public/bookings"], ["/book/soin", "/book/soin"], ["/api/admin/me", "/api/admin/me"],
  ]) assert.equal(logPath(p), want);
});

test("CS-05 : une requête réelle n'écrit pas le jeton dans la sortie standard", async () => {
  const out = [], orig = process.stdout.write.bind(process.stdout);
  t.app.cfg.logRequests = true;
  process.stdout.write = (s, ...r) => { out.push(String(s)); return orig(s, ...r); };
  try { await t.api("GET", "/api/public/bookings/jeton-secret-de-test-0123456789"); await t.api("GET", "/ical/jeton-ical-secret.ics"); } finally { process.stdout.write = orig; t.app.cfg.logRequests = false; }
  const logs = out.join("");
  assert.match(logs, /"path":"\/api\/public\/bookings\/\*\*\*"/);
  assert.ok(!logs.includes("jeton-secret-de-test") && !logs.includes("jeton-ical-secret"));
});

/* ---------- CS-06 ---------- */
test("CS-06 : « supprimer mes données » exige une preuve de propriété de l'adresse (lien envoyé à l'adresse)", async () => {
  await t.api("PUT", "/api/admin/settings", { rgpd_self_erase: true, rgpd_anonymize: false }, S);
  const victim = email();
  const mk = async (i) => {
    const sl = await slotOf(A, i);
    const r = await t.api("POST", "/api/admin/bookings", { serviceId: A.id, start: sl.start, name: "Légitime", email: victim, notify: false }, S);
    assert.equal(r.status, 201, r.text);
    await t.api("POST", `/api/admin/bookings/${r.json.booking.id}/cancel`, { notify: false }, S);
    return r.json.manage_url.split("/booking/")[1];
  };
  const tok = await mk(3);
  const attacker = (await t.api("POST", "/api/admin/bookings", { serviceId: A.id, start: (await slotOf(A, 4)).start, name: "Pirate", email: victim, notify: false }, S)).json;
  await t.api("POST", `/api/admin/bookings/${attacker.booking.id}/cancel`, { notify: false }, S); // l'attaquant a tout annulé : seul le blocage « à venir » ne le gêne plus
  const count = () => Number(t.app.db.prepare("SELECT COUNT(*) c FROM bookings WHERE email=?").get(victim).c);
  const before = count();
  assert.ok(before >= 2);
  // sans configuration de courriel : refusé, rien n'est effacé
  let r = await t.api("POST", `/api/public/bookings/${tok}/erase`, { confirm: true });
  assert.equal(r.status, 409);
  // avec courriel : seule une demande de confirmation part, vers l'adresse de la réservation
  t.app.mail.smtpConfig = () => ({ host: "x" });
  t.app.db.exec("DELETE FROM outbox");
  r = await t.api("POST", `/api/public/bookings/${tok}/erase`, { confirm: true });
  assert.equal(r.status, 202); assert.equal(r.json.sent, true);
  assert.equal(count(), before, "rien n'est effacé sur simple demande");
  const mail = t.app.db.prepare("SELECT * FROM outbox WHERE kind='erase'").get();
  assert.equal(mail.to_addr, victim);
  const code = /[?&]erase=([\w.-]+)/.exec(mail.body)[1];
  assert.ok(!JSON.stringify(t.app.db.prepare("SELECT detail FROM audit WHERE action='rgpd.erase_requested'").all()).includes(code));
  // jeton falsifié, expiré ou d'une autre adresse : refusé
  assert.equal((await t.api("POST", `/api/public/bookings/${tok}/erase`, { confirm: true, code: code.slice(0, -2) + "xx" })).status, 403);
  assert.equal((await t.api("POST", `/api/public/bookings/${tok}/erase`, { confirm: true, code: t.app.rgpd.eraseToken("autre@example.org") })).status, 403);
  assert.equal(t.app.rgpd.checkEraseToken(t.app.rgpd.eraseToken(victim, Date.now() - 2 * 3600000), victim), false);
  assert.equal(count(), before);
  // lien valide : effacement
  r = await t.api("POST", `/api/public/bookings/${tok}/erase`, { confirm: true, code });
  assert.equal(r.status, 200, r.text);
  assert.equal(count(), 0);
  delete t.app.mail.smtpConfig;
  await t.api("PUT", "/api/admin/settings", { rgpd_self_erase: false }, S);
});

/* ---------- CS-07 / CS-11 ---------- */
test("CS-07 : verrouillage par couple IP + compte, progressif, message générique ; le titulaire n'est pas bloqué", async () => {
  const bad = (x, mail = "owner@example.org") => t.api("POST", "/api/admin/login", { email: mail, password: "mauvais-mot-de-passe-1" }, ip(x));
  let last;
  for (let i = 0; i < 4; i++) last = await bad("203.0.113.50");
  assert.equal(last.status, 401);
  last = await bad("203.0.113.50");
  assert.equal(last.status, 429);
  assert.ok(+last.headers.get("retry-after") >= 1);
  assert.ok(!/owner@|verrouill|compte/i.test(last.json.error), "message générique");
  // même IP bloquée : même le bon mot de passe attend
  assert.equal((await t.api("POST", "/api/admin/login", { email: "owner@example.org", password: PW }, ip("203.0.113.50"))).status, 429);
  // depuis une autre adresse, le titulaire se connecte
  const ok = await t.api("POST", "/api/admin/login", { email: "owner@example.org", password: PW }, ip("198.51.100.7"));
  assert.equal(ok.status, 200);
  // un autre compte depuis la même IP n'est pas concerné par le verrou du couple
  assert.equal((await bad("203.0.113.50", "autre@example.org")).status, 401);
});

test("CS-11 : un compte inactif ou sans mot de passe coûte autant de temps qu'un mot de passe faux", async () => {
  t.app.db.prepare("INSERT INTO users(email,name,role,pw_hash,active,created_at) VALUES(?,?,?,?,?,?)").run("inactif@example.org", "Inactif", "staff", U.hashPassword(PW), 0, Date.now());
  t.app.db.prepare("INSERT INTO users(email,name,role,created_at) VALUES(?,?,?,?)").run("invite@example.org", "Invité", "staff", Date.now());
  const time = async (mail, x) => { const t0 = process.hrtime.bigint(); const r = await t.api("POST", "/api/admin/login", { email: mail, password: "mauvais-mot-de-passe-1" }, ip(x)); assert.equal(r.status, 401); return Number(process.hrtime.bigint() - t0) / 1e6; };
  const ref = await time("owner@example.org", "192.0.2.10");
  for (const [m, x] of [["inactif@example.org", "192.0.2.11"], ["invite@example.org", "192.0.2.12"], ["inconnu@example.org", "192.0.2.13"]]) {
    const d = await time(m, x);
    assert.ok(d > ref * 0.4, `${m} : ${d.toFixed(1)} ms contre ${ref.toFixed(1)} ms`);
  }
});

/* ---------- CS-08 / CS-12 / CS-13 ---------- */
test("CS-08 + CS-12 : TOTP non rejouable, codes de secours salés de 80 bits, reset-totp les supprime", async () => {
  const mail = "totp@example.org";
  t.app.db.prepare("INSERT INTO users(email,name,role,pw_hash,created_at) VALUES(?,?,?,?,?)").run(mail, "Totp", "admin", U.hashPassword(PW), Date.now());
  const l = await t.api("POST", "/api/admin/login", { email: mail, password: PW }, ip("192.0.2.20"));
  const T2 = { cookie: l.headers.get("set-cookie").split(";")[0], csrf: l.json.csrf };
  const secret = (await t.api("POST", "/api/admin/me/totp/start", {}, T2)).json.secret;
  const en = await t.api("POST", "/api/admin/me/totp/enable", { code: U.totpAt(secret) }, T2);
  assert.equal(en.status, 200);
  const codes = en.json.recovery_codes;
  assert.equal(codes.length, 8);
  for (const c of codes) assert.match(c, /^[0-9a-f]{5}(-[0-9a-f]{5}){3}$/);
  const stored = t.app.db.prepare("SELECT recovery FROM users WHERE email=?").get(mail).recovery;
  assert.ok(!stored.includes(U.sha256("rc:" + codes[0])) && !stored.includes(codes[0]) && JSON.parse(stored).every((h) => /^h2:[0-9a-f]{64}$/.test(h)));
  const login = (totp) => t.api("POST", "/api/admin/login", { email: mail, password: PW, totp }, ip("192.0.2.20"));
  // le code d'activation ne resservira pas
  assert.equal((await login(U.totpAt(secret))).status, 401);
  const next = U.totpAt(secret, Date.now() + 30000);
  assert.equal((await login(next)).status, 200);
  assert.equal((await login(next)).status, 401, "rejeu refusé dans la fenêtre");
  assert.equal((await login(U.totpAt(secret))).status, 401, "un pas antérieur à celui déjà accepté est refusé");
  // code de secours : une seule fois
  assert.equal((await login(codes[0])).status, 200);
  assert.equal((await login(codes[0])).status, 401);
  // CLI reset-totp : codes de secours et pas mémorisé supprimés
  const r = spawnSync(process.execPath, [path.join(ROOT, "src/cli.js"), "reset-totp", mail], { env: { ...process.env, DATA_DIR: t.dir, BACKUP_AUTO: "false" }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const u = t.app.db.prepare("SELECT recovery,totp_enabled,totp_secret,totp_last_step FROM users WHERE email=?").get(mail);
  assert.deepEqual([u.recovery, u.totp_enabled, u.totp_secret, u.totp_last_step], [null, 0, null, null]);
});

test("CS-12 : les anciens codes de secours (40 bits, SHA-256) restent utilisables jusqu'à régénération", async () => {
  const mail = "legacy-rc@example.org";
  const id = Number(t.app.db.prepare("INSERT INTO users(email,name,role,pw_hash,created_at) VALUES(?,?,?,?,?)").run(mail, "Old", "staff", U.hashPassword(PW), Date.now()).lastInsertRowid);
  const sec = U.newTotpSecret();
  t.app.db.prepare("UPDATE users SET totp_enabled=1, totp_secret=?, recovery=? WHERE id=?").run(U.encrypt(t.app.cfg.secret, sec), JSON.stringify([U.sha256("rc:abcde-01234")]), id);
  const body = { email: mail, password: PW, totp: "abcde-01234" };
  assert.equal((await t.api("POST", "/api/admin/login", body, ip("192.0.2.30"))).status, 200);
  assert.equal((await t.api("POST", "/api/admin/login", body, ip("192.0.2.30"))).status, 401);
});

test("CS-13 : paramètres scrypt dans le hash, ancien format lu, rehash transparent à la connexion", async () => {
  assert.match(U.hashPassword("abcdefghij12"), /^scrypt\$\d+\$8\$1\$[^$]+\$[^$]+$/);
  assert.equal(U.needsRehash(U.hashPassword("x")), false);
  const salt = crypto.randomBytes(16);
  const legacy = `scrypt$${salt.toString("base64")}$${crypto.scryptSync(PW, salt, 64, { N: 16384, r: 8, p: 1 }).toString("base64")}`;
  assert.equal(U.verifyPassword(PW, legacy), true);
  assert.equal(U.verifyPassword("faux", legacy), false);
  assert.equal(U.needsRehash(legacy), true);
  // un hash altéré ne réclame pas une mémoire démesurée
  assert.equal(U.verifyPassword(PW, "scrypt$1073741824$8$1$AAAA$AAAA"), false);
  const mail = "legacy@example.org";
  t.app.db.prepare("INSERT INTO users(email,name,role,pw_hash,created_at) VALUES(?,?,?,?,?)").run(mail, "Legacy", "staff", legacy, Date.now());
  assert.equal((await t.api("POST", "/api/admin/login", { email: mail, password: "faux-mot-de-passe-1" }, ip("192.0.2.40"))).status, 401);
  assert.equal(t.app.db.prepare("SELECT pw_hash FROM users WHERE email=?").get(mail).pw_hash, legacy, "pas de rehash sur échec");
  assert.equal((await t.api("POST", "/api/admin/login", { email: mail, password: PW }, ip("192.0.2.40"))).status, 200);
  const now = t.app.db.prepare("SELECT pw_hash FROM users WHERE email=?").get(mail).pw_hash;
  assert.notEqual(now, legacy); assert.equal(U.needsRehash(now), false); assert.equal(U.verifyPassword(PW, now), true);
});

/* ---------- CS-10 ---------- */
test("CS-10 : garde SSRF : plages privées, IPv6 mappées et embarquées, épinglage de l'IP", async () => {
  const { privateIp, guard } = require("../src/hooks");
  for (const a of ["10.1.2.3", "127.0.0.1", "0.0.0.0", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "198.18.0.1", "192.0.0.1", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fec0::1", "fc00::1", "fd12::1", "ff02::1", "::ffff:172.16.0.1", "::ffff:169.254.1.1", "::ffff:100.64.0.1", "::ffff:7f00:1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe",
    "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2002:a00:1::", "::127.0.0.1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1", "not-an-ip"]) assert.equal(privateIp(a), true, a);
  for (const a of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "100.63.255.255", "198.20.0.1", "2606:4700:4700::1111", "2a00:1450:4009:81f::200e", "::ffff:8.8.8.8", "64:ff9b::808:808"]) assert.equal(privateIp(a), false, a);
  await assert.rejects(guard("https://[::ffff:7f00:1]/x", false), /privée/);
  await assert.rejects(guard("https://[::1]/x", false), /privée/);
  await assert.rejects(guard("https://2130706433/x", false), /privée/); // 127.0.0.1 en décimal
  const u = await guard("https://8.8.8.8/hook", false);
  assert.deepEqual([u.pin.address, u.pin.family], ["8.8.8.8", 4]);
});

/* ---------- CS-15 / CS-17 ---------- */
test("CS-15 : base, sauvegardes et dossier en droits restreints ; Dockerfile /data en 0700", () => {
  assert.equal(fs.statSync(path.join(t.dir, "rdv.db")).mode & 0o777, 0o600);
  assert.equal(fs.statSync(t.dir).mode & 0o777, 0o700);
  const f = require("../src/backup").backup(t.app);
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(f)).mode & 0o777, 0o700);
  assert.match(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8"), /install -d -o node -g node -m 700 \/data/);
});

test("CS-17 : sauvegarde chiffrée v3 (scrypt renforcé), v1 et v2 toujours lisibles", () => {
  const B = require("../src/backup");
  const key = "phrase-de-sauvegarde-assez-longue";
  const app2 = { ...t.app, cfg: { ...t.app.cfg, backupKey: key, backupDir: path.join(t.dir, "bk") } };
  const f = B.backup(app2);
  const raw = fs.readFileSync(f);
  assert.equal(raw.subarray(0, 5).toString(), "RDVB3");
  const o = B.openBackup(f, key);
  assert.equal(o.version, 3); assert.equal(o.secret, t.app.cfg.secret);
  assert.throws(() => B.openBackup(f, "mauvaise-cle"), /incorrecte/);
  assert.equal(B.hasSecret(app2.cfg, path.basename(f)), true);
  // v2 fabriquée à la main (ancienne dérivation)
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), sec = Buffer.from("secret-v2"), len = Buffer.alloc(4); len.writeUInt32BE(sec.length);
  const c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync(key, salt, 32), iv);
  const data = Buffer.concat([c.update(Buffer.concat([len, sec, Buffer.from("SQLITE-FAKE")])), c.final()]);
  const v2 = path.join(t.dir, "rdv-old.db.enc"); fs.writeFileSync(v2, Buffer.concat([Buffer.from("RDVB2"), salt, iv, c.getAuthTag(), data]));
  const o2 = B.openBackup(v2, key);
  assert.deepEqual([o2.version, o2.secret, o2.db.toString()], [2, "secret-v2", "SQLITE-FAKE"]);
});

/* ---------- CS-19 / CS-20 ---------- */
test("CS-19 : Content-Type strictement application/json ; MCP refuse une origine étrangère ; /booking non embarquable", async () => {
  const raw = (type, extra = {}) => fetch(t.base + "/api/admin/login", { method: "POST", headers: { "content-type": type, ...extra }, body: JSON.stringify({ email: "x@example.org", password: "y" }) });
  assert.equal((await raw("text/plain; charset=json")).status, 415);
  assert.equal((await raw("application/jsonx")).status, 415);
  assert.notEqual((await raw("application/json; charset=utf-8", ip("192.0.2.50").headers)).status, 415);
  const rpc = { jsonrpc: "2.0", id: 1, method: "ping" };
  assert.equal((await t.api("POST", "/mcp", rpc, { token: tokWide, headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await t.api("POST", "/mcp", rpc, { token: tokWide })).status, 200);
  t.app.cfg.embedOrigins = ["https://partenaire.example"];
  try {
    const fa = async (p) => (await fetch(t.base + p)).headers.get("content-security-policy").match(/frame-ancestors ([^;]+)/)[1];
    assert.equal(await fa("/book"), "https://partenaire.example");
    assert.equal(await fa("/book/soin"), "https://partenaire.example");
    assert.equal(await fa("/booking/abc"), "'none'");
  } finally { t.app.cfg.embedOrigins = []; }
});

test("CS-20 : une valeur X-Forwarded-For qui n'est pas une adresse IP n'est jamais une clé de limitation", () => {
  const { clientIp } = require("../src/http");
  const req = (xff) => ({ socket: { remoteAddress: "10.0.0.9" }, headers: { "x-forwarded-for": xff } });
  assert.equal(clientIp(req("198.51.100.4"), 1), "198.51.100.4");
  assert.equal(clientIp(req("<script>"), 1), "10.0.0.9");
  assert.equal(clientIp(req("1.2.3.4, 198.51.100.4"), 1), "198.51.100.4");
});
