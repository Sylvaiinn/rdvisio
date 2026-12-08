"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, nextWeekday } = require("./helper");
const U = require("../src/util");

let t, S;
test.before(async () => { t = await boot({ WEBHOOKS_ENABLED: "true" }); });
test.after(async () => { await t.stop(); });

const post = (url, body, s) => t.api("POST", url, body, s);

test("installation : une seule fois, mot de passe contrôlé", async () => {
  let r = await post("/api/admin/setup", { email: "o@example.org", name: "Proprio", password: "court" });
  assert.equal(r.status, 400);
  S = await t.session("o@example.org");
  assert.ok(S.cookie && S.csrf);
  r = await post("/api/admin/setup", { email: "x@example.org", name: "Autre", password: "Un-mot-de-passe-solide-42" });
  assert.equal(r.status, 409);
});

test("CSRF : une écriture sans jeton est refusée, avec origine étrangère aussi", async () => {
  let r = await t.api("POST", "/api/admin/resources", { name: "X" }, { cookie: S.cookie });
  assert.equal(r.status, 403);
  r = await t.api("POST", "/api/admin/resources", { name: "X" }, { cookie: S.cookie, csrf: S.csrf, headers: { origin: "https://evil.example" } });
  assert.equal(r.status, 403);
  r = await t.api("GET", "/api/admin/services");
  assert.equal(r.status, 401);
});

let service, resource;
test("configuration : ressource, horaires, service", async () => {
  let r = await post("/api/admin/resources", { name: "Cabinet", availability: [1, 2, 3, 4, 5].flatMap((d) => [{ weekday: d, start: "09:00", end: "12:00" }, { weekday: d, start: "14:00", end: "17:00" }]) }, S);
  assert.equal(r.status, 201); resource = r.json;
  assert.equal(resource.availability.length, 10);
  r = await post("/api/admin/services", { name: "Séance d'une heure", duration_min: 60, buffer_after: 15, price_cents: 5000 }, S);
  assert.equal(r.status, 201); service = r.json;
  assert.equal(service.slug, "seance-d-une-heure");
  r = await post("/api/admin/services", { name: "x", duration_min: 3 }, S);
  assert.equal(r.status, 400);
});

let monday;
test("créneaux : horaires, pas, marges", async () => {
  monday = nextWeekday(1);
  const r = await t.api("GET", `/api/public/services/${service.slug}/slots?from=${monday}&days=1`);
  assert.equal(r.status, 200);
  const hours = r.json.slots.map((s) => U.localParts(s.start, "Europe/Paris")).map((p) => `${U.pad(p.h)}:${U.pad(p.mi)}`);
  // matin 09-12 : 3 créneaux d'1 h ; après-midi 14-17 : 3
  assert.deepEqual(hours, ["09:00", "10:00", "11:00", "14:00", "15:00", "16:00"]);
  // jour fermé
  const sat = nextWeekday(6);
  const r2 = await t.api("GET", `/api/public/services/${service.slug}/slots?from=${sat}&days=1`);
  assert.equal(r2.json.slots.length, 0);
});

let cfgPub;
async function ticket() { cfgPub = (await t.api("GET", "/api/public/config")).json; return cfgPub.ticket; }
let first;
test("réservation publique : succès, conflit, anti-abus", async () => {
  const slots = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${monday}&days=1`)).json.slots;
  const body = (i, extra = {}) => ({ slug: service.slug, start: slots[i].start, name: "Alice Martin", email: `alice${i}@example.org`, phone: "0600000000", ...extra });
  // honeypot
  let r = await post("/api/public/bookings", { ...body(0, { website: "http://spam" }), ticket: await ticket() });
  assert.equal(r.status, 400);
  // ticket falsifié
  r = await post("/api/public/bookings", { ...body(0), ticket: { ...(await ticket()), sig: "00" } });
  assert.equal(r.status, 400);
  // ok
  r = await post("/api/public/bookings", { ...body(0), ticket: await ticket() });
  assert.equal(r.status, 201, r.text);
  first = r.json;
  assert.ok(first.token.length >= 30 && first.manage_url.endsWith(first.token));
  // même créneau : refusé
  r = await post("/api/public/bookings", { ...body(0, { email: "bob@example.org" }), ticket: await ticket() });
  assert.equal(r.status, 409);
  // ticket réutilisé
  const tk = await ticket();
  r = await post("/api/public/bookings", { ...body(2), ticket: tk }); assert.equal(r.status, 201);
  r = await post("/api/public/bookings", { ...body(3), ticket: tk }); assert.equal(r.status, 400);
  // marge après : le créneau de 10:00 est occupé, 11:00 reste libre -> 09:00 réservé bloque 09:00-10:15 ; 10:00 déjà pris ci-dessus ; 11:00 libre
  const left = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${monday}&days=1`)).json.slots.map((s) => U.localParts(s.start, "Europe/Paris").h);
  assert.deepEqual(left, [14, 15, 16]);
});

test("gestion par le client : lecture, déplacement, annulation", async () => {
  const tok = first.token;
  let r = await t.api("GET", `/api/public/bookings/${tok}`);
  assert.equal(r.status, 200); assert.equal(r.json.booking.status, "confirmed");
  assert.equal((await t.api("GET", "/api/public/bookings/jetonquinexistepas0000000000")).status, 404);
  const sl = (await t.api("GET", `/api/public/bookings/${tok}/slots?from=${monday}&days=1`)).json.slots;
  assert.ok(sl.some((s) => U.localParts(s.start, "Europe/Paris").h === 9), "son propre créneau reste proposé");
  r = await post(`/api/public/bookings/${tok}/move`, { start: sl.find((s) => U.localParts(s.start, "Europe/Paris").h === 14).start });
  assert.equal(r.status, 200);
  assert.equal(U.localParts(r.json.booking.start, "Europe/Paris").h, 14);
  r = await post(`/api/public/bookings/${tok}/cancel`, {});
  assert.equal(r.status, 200); assert.equal(r.json.booking.status, "cancelled");
  r = await post(`/api/public/bookings/${tok}/cancel`, {});
  assert.equal(r.status, 409);
  const ics = await t.api("GET", `/booking/${tok}/ics`);
  assert.match(ics.text, /BEGIN:VCALENDAR[\s\S]*STATUS:CANCELLED/);
});

test("liste d'attente et courriels en file", async () => {
  const sl = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${monday}&days=1`)).json.slots;
  // la liste d'attente n'est proposée que pour un jour complet : on remplit d'abord toute la journée
  const fill = [];
  for (let free = sl; free.length; free = t.app.slots.getSlots(service, monday, 1, {})) fill.push(t.app.bookings.create({ actorType: "system" }, { serviceId: service.id, start: free[0].start, name: "Dan", email: fill.length ? `dan${fill.length}@example.org` : "dan@example.org" }, { notify: false }).booking);
  let r = await post("/api/public/waitlist", { slug: service.slug, date: monday, name: "Carla", email: "carla@example.org", ticket: await ticket() });
  assert.equal(r.status, 201);
  await post(`/api/admin/bookings/${fill[0].id}/cancel`, { reason: "test" }, S);
  for (const b of fill.slice(1)) t.app.bookings.cancel({ actorType: "system" }, b.id, "", { notify: false });
  const mails = t.app.db.prepare("SELECT to_addr,kind FROM outbox").all();
  assert.ok(mails.some((m) => m.to_addr === "carla@example.org" && m.kind === "waitlist"));
  assert.ok(mails.some((m) => m.to_addr === "alice0@example.org" && m.kind === "confirmation"));
  assert.ok(mails.some((m) => m.to_addr === "dan@example.org" && m.kind === "cancellation"));
});

test("capacité : atelier collectif de 3 places", async () => {
  let r = await post("/api/admin/services", { name: "Atelier", duration_min: 120, capacity: 3, step_min: 120 }, S);
  const ws = r.json;
  const tue = nextWeekday(2);
  const slots = (await t.api("GET", `/api/public/services/${ws.slug}/slots?from=${tue}&days=1`)).json.slots;
  assert.ok(slots.length >= 1 && slots[0].spots === 3);
  for (let i = 0; i < 3; i++) {
    r = await post("/api/admin/bookings", { serviceId: ws.id, start: slots[0].start, name: `Part ${i}`, email: `p${i}@example.org` }, S);
    assert.equal(r.status, 201, r.text);
  }
  r = await post("/api/admin/bookings", { serviceId: ws.id, start: slots[0].start, name: "Trop", email: "trop@example.org" }, S);
  assert.equal(r.status, 409);
  const after = (await t.api("GET", `/api/public/services/${ws.slug}/slots?from=${tue}&days=1`)).json.slots;
  assert.ok(!after.some((s) => s.start === slots[0].start));
});

test("exceptions : une période bloquée retire les créneaux", async () => {
  const wed = nextWeekday(3);
  const before = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${wed}&days=1`)).json.slots;
  const [y, m, d] = wed.split("-").map(Number);
  const s = U.zonedToUtc(y, m, d, 0, 0, "Europe/Paris"), e = U.zonedToUtc(y, m, d, 23, 59, "Europe/Paris");
  const r = await post("/api/admin/exceptions", { start: s, end: e, reason: "congé" }, S);
  assert.equal(r.status, 201);
  const after = (await t.api("GET", `/api/public/services/${service.slug}/slots?from=${wed}&days=1`)).json.slots;
  assert.ok(before.length > 0 && after.length === 0);
});

test("jetons d'API : portées, restriction de service, secret non rejoué", async () => {
  let r = await post("/api/admin/tokens", { name: "lecture", scopes: ["read"] }, S);
  assert.equal(r.status, 201); const ro = r.json.token;
  assert.match(ro, /^rdv_/);
  r = await post("/api/admin/tokens", { name: "écriture", scopes: ["read", "write"] }, S);
  const rw = r.json.token;
  assert.equal((await t.api("GET", "/api/admin/bookings", undefined, { token: ro })).status, 200);
  assert.equal((await t.api("GET", "/api/admin/services", undefined, { token: ro })).status, 200);
  assert.equal((await t.api("POST", "/api/admin/services", { name: "Hack", duration_min: 30 }, { token: rw })).status, 403);
  assert.equal((await t.api("GET", "/api/admin/audit", undefined, { token: rw })).status, 403);
  assert.equal((await t.api("GET", "/api/admin/tokens", undefined, { token: rw })).status, 403);
  assert.equal((await t.api("GET", "/api/admin/bookings", undefined, { token: "rdv_faux" })).status, 401);
  // restreint à un service
  r = await post("/api/admin/tokens", { name: "limité", scopes: ["read"], service_ids: [service.id] }, S);
  const lim = r.json.token;
  const list = (await t.api("GET", "/api/admin/bookings?limit=1000", undefined, { token: lim })).json.items;
  assert.ok(list.length > 0 && list.every((b) => b.service.id === service.id));
  const atelier = t.app.db.prepare("SELECT id FROM bookings WHERE service_id<>?").get(service.id);
  assert.equal((await t.api("GET", `/api/admin/bookings/${atelier.id}`, undefined, { token: lim })).status, 404);
  // le secret n'est stocké qu'en haché
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM api_tokens WHERE hash=?").get(ro).c, 0);
});

test("MCP : initialisation, outils, portées, écriture journalisée", async () => {
  const mk = async (scopes, extra = {}) => (await post("/api/admin/tokens", { name: "mcp-" + scopes.join(""), scopes, ...extra }, S)).json.token;
  const rd = await mk(["read"]), wr = await mk(["read", "write"]);
  const rpc = (token, method, params, id = 1) => t.api("POST", "/mcp", { jsonrpc: "2.0", id, method, params }, { token });
  assert.equal((await t.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
  let r = await rpc(rd, "initialize", { protocolVersion: "2025-03-26" });
  assert.equal(r.json.result.serverInfo.name, "rdvisio");
  r = await rpc(rd, "tools/list");
  const names = r.json.result.tools.map((x) => x.name);
  assert.ok(names.includes("find_slots") && !names.includes("cancel_booking"));
  r = await rpc(wr, "tools/list");
  const cancel = r.json.result.tools.find((x) => x.name === "cancel_booking");
  assert.equal(cancel.annotations.destructiveHint, true);
  // lecture
  r = await rpc(rd, "tools/call", { name: "list_services", arguments: {} });
  assert.ok(JSON.parse(r.json.result.content[0].text).length >= 2);
  // écriture refusée avec un jeton en lecture
  r = await rpc(rd, "tools/call", { name: "cancel_booking", arguments: { id: 1 } });
  assert.equal(r.json.result.isError, true);
  // écriture : créer puis déplacer, sans e-mail par défaut
  const fri = nextWeekday(5, 4);
  const sl = JSON.parse((await rpc(wr, "tools/call", { name: "find_slots", arguments: { serviceId: service.id, from: fri, days: 1 } })).json.result.content[0].text).slots;
  const mailsBefore = t.app.db.prepare("SELECT COUNT(*) c FROM outbox").get().c;
  r = await rpc(wr, "tools/call", { name: "create_booking", arguments: { serviceId: service.id, start: sl[0].start, name: "Via MCP", email: "mcp@example.org" } });
  assert.ok(!r.json.result.isError, r.text);
  const bk = JSON.parse(r.json.result.content[0].text);
  assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM outbox").get().c, mailsBefore, "aucun e-mail sans notify=true");
  r = await rpc(wr, "tools/call", { name: "cancel_booking", arguments: { id: bk.id, reason: "test" } });
  assert.equal(JSON.parse(r.json.result.content[0].text).status, "cancelled");
  const ev = t.app.db.prepare("SELECT * FROM audit WHERE action='booking.cancelled' ORDER BY id DESC").get();
  assert.equal(ev.via_token, 1); assert.equal(ev.actor_type, "token");
  assert.equal((await rpc(wr, "inconnue", {}, 9)).json.error.code, -32601);
});

test("audit : filtres, export CSV sûr, journal des échecs de connexion", async () => {
  for (let i = 0; i < 2; i++) await post("/api/admin/login", { email: "o@example.org", password: "mauvais" });
  let r = await t.api("GET", "/api/admin/audit?action=auth.login_failed", undefined, S);
  assert.equal(r.json.items.length, 2); assert.equal(r.json.schema, "rdv.audit/1");
  await post("/api/admin/bookings", { serviceId: service.id, start: Date.now() + 40 * 864e5, name: "=cmd|calc", email: "z@example.org", force: true }, S);
  r = await t.api("GET", "/api/admin/audit/export?format=csv", undefined, S);
  assert.match(r.text, /^id,ts,actor_type/);
  r = await t.api("GET", "/api/admin/bookings/export", undefined, S);
  assert.ok(!/(^|,)=cmd/m.test(r.text), "injection de formule neutralisée");
});

test("verrouillage de connexion après trop d'échecs", async () => {
  let last;
  for (let i = 0; i < 8; i++) last = await post("/api/admin/login", { email: "verrou@example.org", password: "x" });
  assert.equal(last.status, 429);
});

test("TOTP : activation puis connexion en deux temps", async () => {
  let r = await post("/api/admin/me/totp/start", {}, S);
  const secret = r.json.secret;
  r = await post("/api/admin/me/totp/enable", { code: "000000" }, S); assert.equal(r.status, 400);
  r = await post("/api/admin/me/totp/enable", { code: U.totpAt(secret) }, S); assert.equal(r.status, 200);
  const rc = r.json.recovery_codes;
  assert.equal(rc.length, 8); assert.match(rc[0], /^[0-9a-f]{5}(-[0-9a-f]{5}){3}$/);
  assert.ok(!t.app.db.prepare("SELECT recovery FROM users WHERE id=1").get().recovery.includes(rc[0]), "codes de secours hachés");
  r = await post("/api/admin/login", { email: "o@example.org", password: "Un-mot-de-passe-solide-42" });
  assert.equal(r.status, 401); assert.equal(r.json.totp_required, true);
  r = await post("/api/admin/login", { email: "o@example.org", password: "Un-mot-de-passe-solide-42", totp: U.totpAt(secret, Date.now() + 30000) }); // le code d'activation n'est plus rejouable
  assert.equal(r.status, 200);
  assert.ok(!t.app.db.prepare("SELECT totp_secret FROM users WHERE id=1").get().totp_secret.includes(secret), "secret chiffré au repos");
  r = await post("/api/admin/login", { email: "o@example.org", password: "Un-mot-de-passe-solide-42", totp: rc[0] });
  assert.equal(r.status, 200, "un code de secours ouvre la session");
  r = await post("/api/admin/login", { email: "o@example.org", password: "Un-mot-de-passe-solide-42", totp: rc[0] });
  assert.equal(r.status, 401, "mais une seule fois");
});

test("SMTP : configuration par l'interface, mot de passe chiffré et jamais relu", async () => {
  let r = await t.api("GET", "/api/admin/smtp", undefined, S); assert.equal(r.json.source, null);
  r = await t.api("PUT", "/api/admin/smtp", { host: "smtp.example.org", port: 465, secure: "tls", user: "me@example.org", password: "app-password-secret", from: "Cabinet <rdv@example.org>" }, S);
  assert.equal(r.status, 200); assert.equal(r.json.has_password, true); assert.ok(!JSON.stringify(r.json).includes("app-password-secret"));
  const raw = t.app.db.prepare("SELECT value FROM settings WHERE key='smtp'").get().value;
  assert.ok(!raw.includes("app-password-secret"), "mot de passe chiffré au repos");
  assert.equal(t.app.mail.smtpConfig().pass, "app-password-secret");
  // mise à jour sans mot de passe : l'ancien est conservé
  r = await t.api("PUT", "/api/admin/smtp", { host: "smtp.example.org", port: 587, secure: "starttls", user: "me@example.org", from: "rdv@example.org" }, S);
  assert.equal(t.app.mail.smtpConfig().pass, "app-password-secret");
  assert.equal((await t.api("PUT", "/api/admin/smtp", { host: "h", port: 99999, secure: "tls" }, S)).status, 400);
  const tk = (await post("/api/admin/tokens", { name: "adm", scopes: ["read", "write", "admin"] }, S)).json.token;
  assert.equal((await t.api("GET", "/api/admin/smtp", undefined, { token: tk })).status, 403, "réservé à la session web");
  // test d'envoi vers un serveur injoignable : erreur lisible, pas de 500
  r = await t.api("POST", "/api/admin/smtp/test", { to: "x@example.org" }, S);
  assert.equal(r.status, 200); assert.equal(r.json.ok, false); assert.ok(r.json.error);
  await t.api("DELETE", "/api/admin/smtp", undefined, S);
});

test("modèles métier : application et vocabulaire", async () => {
  assert.equal((await post("/api/admin/templates/conseil/apply", {}, S)).status, 409); // instance non vide : confirmation requise (v19 n12)
  const r = await post("/api/admin/templates/conseil/apply", { confirm: true }, S);
  assert.equal(r.status, 200); assert.equal(r.json.created, 3);
  const cfg = (await t.api("GET", "/api/public/config")).json;
  assert.equal(cfg.vocab.provider, "consultant");
  assert.ok(cfg.services.some((s) => s.name.startsWith("Premier échange")));
});

test("réglages : validation et en-têtes de sécurité", async () => {
  let r = await t.api("PUT", "/api/admin/settings", { brand_color: "rouge" }, S);
  assert.equal(r.status, 400);
  r = await t.api("PUT", "/api/admin/settings", { brand_name: "Cabinet Test", brand_color: "#aa3300", tz: "Europe/Zurich", confirm: true }, S);
  assert.equal(r.status, 200);
  const css = await t.api("GET", "/theme.css"); assert.match(css.text, /#aa3300/);
  const page = await fetch(t.base + "/admin");
  assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  await t.api("PUT", "/api/admin/settings", { tz: "Europe/Paris" }, S);
});

test("webhooks : refus des cibles privées, signature vérifiable", async () => {
  let r = await post("/api/admin/webhooks", { url: "http://127.0.0.1:9/hook" }, S);
  assert.equal(r.status, 201);
  const secret = r.json.secret;
  await t.app.hooks.deliver();
  // aucun événement en attente, on en force un
  await post("/api/admin/webhooks/1/test", {}, S);
  await t.app.hooks.deliver();
  const d = t.app.db.prepare("SELECT * FROM webhook_deliveries ORDER BY id DESC").get();
  assert.match(d.error, /HTTPS requis|adresse privée/);
  assert.equal(t.app.hooks.sign(secret, 1, "x"), "sha256=" + U.hmac(secret, "1.x"));
});

test("sauvegarde chiffrée et restauration", async () => {
  const { backup, decryptFile } = require("../src/backup");
  t.app.cfg.backupKey = "phrase-secrete-de-test";
  const f = backup(t.app);
  assert.ok(f.endsWith(".enc"));
  const raw = decryptFile(f, "phrase-secrete-de-test");
  assert.equal(raw.subarray(0, 15).toString(), "SQLite format 3");
  assert.throws(() => decryptFile(f, "mauvaise"));
});
