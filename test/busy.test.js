"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { boot } = require("./helper");
const U = require("../src/util");
const { parseICS, checkTarget, fetchICS, normIp } = require("../src/busy");

const NOW = Date.UTC(2026, 5, 1, 12, 0, 0); // lundi 1er juin 2026, 12:00 UTC
const TZ = "Europe/Paris";
const cal = (...ev) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...ev, "END:VCALENDAR"].join("\r\n");
const vev = (...l) => ["BEGIN:VEVENT", ...l, "END:VEVENT"].join("\r\n");
const parse = (text, o = {}) => parseICS(text, { now: NOW, tz: TZ, ...o });
const iso = (ms) => new Date(ms).toISOString().slice(0, 16) + "Z";
const starts = (r) => r.events.map((e) => iso(e.start));

/* ---------- analyseur ---------- */
test("UTC, dépliage de lignes, DTEND/DURATION", () => {
  const r = parse(cal(vev("UID:a@x", "SUMMARY:Un titre très long", " suite pliée", "DTSTART:20260610T080000Z", "DTEND:20260610T090000Z"), vev("UID:b@x", "DTSTART:20260611T080000Z", "DURATION:PT1H30M"), vev("UID:c@x", "DTSTART:20260612T080000Z", "DURATION:P1DT2H")));
  assert.deepEqual(r.events.map((e) => [e.uid, iso(e.start), iso(e.end)]), [["a@x", "2026-06-10T08:00Z", "2026-06-10T09:00Z"], ["b@x", "2026-06-11T08:00Z", "2026-06-11T09:30Z"], ["c@x", "2026-06-12T08:00Z", "2026-06-13T10:00Z"]]);
});

test("TZID via Intl (été et hiver), fuseaux Windows/Mozilla, heure flottante", () => {
  const r = parse(cal(
    vev("UID:t1", "DTSTART;TZID=America/New_York:20260715T090000", "DTEND;TZID=America/New_York:20260715T100000"),
    vev("UID:t3", "DTSTART:20260720T140000", "DTEND:20260720T150000"),
    vev("UID:t4", "DTSTART;TZID=Romance Standard Time:20260721T100000", "DTEND;TZID=Romance Standard Time:20260721T110000"),
    vev("UID:t5", 'DTSTART;TZID="/mozilla.org/20050126_1/Europe/Paris":20260722T100000', 'DTEND;TZID="/mozilla.org/20050126_1/Europe/Paris":20260722T110000')));
  const m = Object.fromEntries(r.events.map((e) => [e.uid, iso(e.start)]));
  assert.equal(m.t1, "2026-07-15T13:00Z"); // EDT = UTC-4
  assert.equal(m.t3, "2026-07-20T12:00Z"); // flottant lu en Europe/Paris (UTC+2)
  assert.equal(m.t4, "2026-07-21T08:00Z");
  assert.equal(m.t5, "2026-07-22T08:00Z");
  const w = parseICS(cal(vev("UID:w", "DTSTART;TZID=Europe/Paris:20261201T090000", "DTEND;TZID=Europe/Paris:20261201T100000")), { now: Date.UTC(2026, 10, 20), tz: TZ });
  assert.equal(iso(w.events[0].start), "2026-12-01T08:00Z"); // CET = UTC+1
});

test("journée entière : DTEND exclusif, sans DTEND = 1 jour, dans le fuseau de l'établissement", () => {
  const r = parse(cal(vev("UID:d1", "DTSTART;VALUE=DATE:20260610", "DTEND;VALUE=DATE:20260612"), vev("UID:d2", "DTSTART;VALUE=DATE:20260620")));
  assert.deepEqual(r.events.map((e) => [iso(e.start), iso(e.end)]), [["2026-06-09T22:00Z", "2026-06-11T22:00Z"], ["2026-06-19T22:00Z", "2026-06-20T22:00Z"]]);
});

test("RRULE : DAILY + COUNT", () => {
  const r = parse(cal(vev("UID:r", "DTSTART;TZID=Europe/Paris:20260610T090000", "DTEND;TZID=Europe/Paris:20260610T100000", "RRULE:FREQ=DAILY;COUNT=3")));
  assert.deepEqual(starts(r), ["2026-06-10T07:00Z", "2026-06-11T07:00Z", "2026-06-12T07:00Z"]);
});

test("RRULE : WEEKLY INTERVAL=2 BYDAY UNTIL + EXDATE", () => {
  const r = parse(cal(vev("UID:w", "DTSTART;TZID=Europe/Paris:20260601T100000", "DTEND;TZID=Europe/Paris:20260601T110000", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20260630T235959Z", "EXDATE;TZID=Europe/Paris:20260615T100000")));
  assert.deepEqual(starts(r), ["2026-06-01T08:00Z", "2026-06-03T08:00Z", "2026-06-17T08:00Z", "2026-06-29T08:00Z"]);
});

test("RRULE : MONTHLY dernier vendredi, jour 31, YEARLY journée entière", () => {
  let r = parse(cal(vev("UID:m", "DTSTART;TZID=Europe/Paris:20260626T140000", "DTEND;TZID=Europe/Paris:20260626T150000", "RRULE:FREQ=MONTHLY;BYDAY=-1FR")));
  assert.deepEqual(starts(r), ["2026-06-26T12:00Z", "2026-07-31T12:00Z", "2026-08-28T12:00Z", "2026-09-25T12:00Z"]);
  r = parse(cal(vev("UID:m31", "DTSTART;TZID=Europe/Paris:20260131T090000", "DTEND;TZID=Europe/Paris:20260131T100000", "RRULE:FREQ=MONTHLY")));
  assert.deepEqual(starts(r), ["2026-07-31T07:00Z", "2026-08-31T07:00Z"], "les mois sans 31 sont sautés");
  r = parse(cal(vev("UID:y", "DTSTART;VALUE=DATE:20240615", "RRULE:FREQ=YEARLY")));
  assert.deepEqual(r.events.map((e) => iso(e.start)), ["2026-06-14T22:00Z"]);
});

test("RRULE : l'heure locale suit le changement d'heure", () => {
  const r = parseICS(cal(vev("UID:s", "DTSTART;TZID=Europe/Paris:20261003T100000", "DTEND;TZID=Europe/Paris:20261003T110000", "RRULE:FREQ=WEEKLY;COUNT=5")), { now: Date.UTC(2026, 9, 1), tz: TZ });
  assert.deepEqual(starts(r), ["2026-10-03T08:00Z", "2026-10-10T08:00Z", "2026-10-17T08:00Z", "2026-10-24T08:00Z", "2026-10-31T09:00Z"]);
});

test("RECURRENCE-ID : l'occurrence déplacée remplace l'originale", () => {
  const r = parse(cal(
    vev("UID:s", "DTSTART:20260602T080000Z", "DTEND:20260602T090000Z", "RRULE:FREQ=WEEKLY;COUNT=3"),
    vev("UID:s", "RECURRENCE-ID:20260609T080000Z", "DTSTART:20260609T150000Z", "DTEND:20260609T160000Z")));
  assert.deepEqual(starts(r), ["2026-06-02T08:00Z", "2026-06-09T15:00Z", "2026-06-16T08:00Z"]);
});

test("annulés ignorés ; transparents marqués ; hors fenêtre exclus ; entrée corrompue sans exception", () => {
  const r = parse(cal(
    vev("UID:c", "STATUS:CANCELLED", "DTSTART:20260610T080000Z", "DTEND:20260610T090000Z"),
    vev("UID:t", "TRANSP:TRANSPARENT", "DTSTART:20260611T080000Z", "DTEND:20260611T090000Z"),
    vev("UID:ok", "TRANSP:OPAQUE", "DTSTART:20260612T080000Z", "DTEND:20260612T090000Z"),
    vev("UID:old", "DTSTART:20240101T080000Z", "DTEND:20240101T090000Z"),
    vev("UID:far", "DTSTART:20261201T080000Z", "DTEND:20261201T090000Z"),
    vev("UID:bad", "DTSTART:pas-une-date"),
    vev("UID:alarm", "DTSTART:20260613T080000Z", "DTEND:20260613T090000Z", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "END:VALARM")));
  assert.deepEqual(r.events.map((e) => [e.uid, e.transp]), [["t", "TRANSPARENT"], ["ok", "OPAQUE"], ["alarm", "OPAQUE"]]);
  assert.equal(r.skipped, 1);
  assert.deepEqual(parse("garbage\r\n\x00\x01").events, []);
  assert.deepEqual(parse("").events, []);
});

test("limite de 5000 événements", () => {
  const evs = []; for (let i = 0; i < 6000; i++) evs.push(vev(`UID:e${i}`, "DTSTART:20260610T080000Z", "DTEND:20260610T090000Z"));
  const r = parse(cal(...evs));
  assert.equal(r.events.length, 5000); assert.equal(r.truncated, true);
});

/* ---------- SSRF ---------- */
const refused = async (url, allow) => { await assert.rejects(() => checkTarget(new URL(url), allow), /refusé|requis|introuvable/i, url); };
test("SSRF : cibles privées, loopback, métadonnées refusées par défaut", async () => {
  for (const u of ["https://127.0.0.1/c.ics", "https://10.1.2.3/c.ics", "https://192.168.0.5/c.ics", "https://172.16.0.1/c.ics", "https://[::1]/c.ics", "https://[::ffff:7f00:1]/c.ics", "https://[::ffff:127.0.0.1]/c.ics",
    "https://169.254.169.254/latest/meta-data", "https://[::ffff:a9fe:a9fe]/", "https://[fd00:ec2::254]/", "https://localhost/c.ics", "https://2130706433/c.ics", "https://0x7f.1/", "https://metadata.google.internal/", "https://100.100.100.200/"]) await refused(u, false);
  await refused("http://93.184.216.34/c.ics", false); // HTTP refusé sans (d)
});
test("SSRF : avec (d), le privé passe mais jamais les métadonnées cloud / lien-local", async () => {
  await checkTarget(new URL("http://127.0.0.1:8080/c.ics"), true);
  await checkTarget(new URL("http://192.168.1.10/c.ics"), true);
  for (const u of ["http://169.254.169.254/", "https://169.254.169.254/", "http://[::ffff:169.254.169.254]/", "http://[::ffff:a9fe:a9fe]/", "http://metadata.google.internal/", "http://169.254.1.1/", "http://[fe80::1]/", "http://[fd00:ec2::254]/"]) await refused(u, true);
  assert.equal(normIp("::ffff:7f00:1"), "127.0.0.1");
});
test("schémas non HTTP refusés", async () => {
  for (const u of ["file:///etc/passwd", "ftp://example.org/c.ics", "gopher://x/", "javascript:alert(1)", "", "pas une url"]) await assert.rejects(() => fetchICS(u, { allowPrivate: true }), /invalide|refusé/i, u);
});

/* ---------- bout en bout ---------- */
let t, S, svc, resA, resB, srv, srvBase, mode = "ok", icsBody = "";
const SECRET = "SECRETTOKEN123";
const post = (u, b) => t.api("POST", u, b, S), put = (u, b) => t.api("PUT", u, b, S), patch = (u, b) => t.api("PATCH", u, b, S), get = (u) => t.api("GET", u, undefined, S);
const service = () => t.app.db.prepare("SELECT * FROM services WHERE id=?").get(svc.id);
const day = U.addDays(U.localParts(Date.now(), TZ), 5);
const at = (h) => U.zonedToUtc(day.y, day.m, day.d, h, 0, TZ);
const ymd = `${day.y}${U.pad(day.m)}${U.pad(day.d)}`;
const slotHours = () => t.app.slots.getSlots(service(), U.dateStr(day), 1).map((s) => U.localParts(s.start, TZ).h);
const freeFor = (rid, h) => t.app.slots.check(service(), at(h), { resourceId: rid, force: true });
const addCal = (path, extra = {}) => post("/api/admin/busy/calendars", { label: "Externe", url: `${srvBase}${path}`, ...extra });
const busyList = async () => (await get("/api/admin/busy")).json;
const events = (id) => t.app.db.prepare("SELECT * FROM external_events WHERE calendar_id=? ORDER BY start_ts").all(id);

test.before(async () => {
  srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/redirect") { res.writeHead(302, { location: "/cal.ics?token=" + SECRET }); return res.end(); }
    if (u.pathname === "/to-meta") { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" }); return res.end("LEAKME"); }
    if (u.pathname === "/big") { res.writeHead(200, { "content-type": "text/calendar" }); return res.end("BEGIN:VCALENDAR\r\n" + "X-PAD:" + "a".repeat(6 * 1024 * 1024) + "\r\nEND:VCALENDAR"); }
    if (u.pathname === "/html") { res.writeHead(200); return res.end("<html>LEAKME</html>"); }
    if (u.pathname === "/cal.ics" || u.pathname.startsWith("/c/")) {
      if (mode === "fail") { res.writeHead(500); return res.end("LEAKME erreur interne"); }
      if (u.pathname === "/cal.ics" && u.searchParams.get("token") !== SECRET) { res.writeHead(403); return res.end("LEAKME interdit"); }
      res.writeHead(200, { "content-type": "text/calendar" }); return res.end(u.pathname === "/c/all" ? allBody : icsBody);
    }
    res.writeHead(404); res.end("LEAKME");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  srvBase = `http://127.0.0.1:${srv.address().port}`;
  t = await boot(); S = await t.session();
  const avail = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "09:00", end: "17:00" }));
  resA = (await post("/api/admin/resources", { name: "A", availability: avail })).json;
  resB = (await post("/api/admin/resources", { name: "B", availability: avail })).json;
  svc = (await post("/api/admin/services", { name: "Séance", duration_min: 60, min_notice_min: 0, max_days_ahead: 60 })).json;
  icsBody = cal(vev("UID:x1", `DTSTART;TZID=Europe/Paris:${ymd}T100000`, `DTEND;TZID=Europe/Paris:${ymd}T110000`, "SUMMARY:Privé"));
  allBody = cal(vev("UID:x2", `DTSTART;TZID=Europe/Paris:${ymd}T140000`, `DTEND;TZID=Europe/Paris:${ymd}T150000`));
});
let allBody = "";
test.after(async () => { await t.stop(); await new Promise((r) => srv.close(r)); });

test("réglages : désactivé par défaut, bornes de fréquence", async () => {
  const s = (await get("/api/admin/settings")).json.settings;
  assert.equal(s.busy_enabled, false); assert.equal(s.busy_refresh_min, 60); assert.equal(s.busy_allow_private, false);
  assert.equal((await put("/api/admin/settings", { busy_refresh_min: 14 })).status, 400);
  assert.equal((await put("/api/admin/settings", { busy_refresh_min: 1441 })).status, 400);
  assert.equal((await put("/api/admin/settings", { busy_refresh_min: 15 })).status, 200);
  assert.equal((await put("/api/admin/settings", { busy_refresh_min: 1440 })).status, 200);
  assert.equal((await put("/api/admin/settings", { busy_refresh_min: 60 })).status, 200);
  assert.equal((await put("/api/admin/settings", { busy_enabled: "oui" })).status, 400);
  assert.equal((await t.api("GET", "/api/admin/busy")).status, 401);
});

test("(d) désactivé : URL locale, privée, HTTP et métadonnées refusées à l'ajout", async () => {
  for (const url of [`${srvBase}/cal.ics`, "https://127.0.0.1/c.ics", "https://10.0.0.8/c.ics", "http://example.org/c.ics", "https://169.254.169.254/latest/meta-data", "https://[::1]/x", "file:///etc/passwd"]) {
    const r = await post("/api/admin/busy/calendars", { label: "x", url });
    assert.equal(r.status, 400, url + " " + r.text);
  }
  const r = await post("/api/admin/busy/test", { url: `${srvBase}/cal.ics?token=${SECRET}` });
  assert.equal(r.json.ok, false); assert.doesNotMatch(r.text, new RegExp(SECRET));
  assert.equal((await busyList()).items.length, 0);
});

test("(d) activé : import, blocage par agenda puis pour tous, redirection revalidée", async () => {
  assert.equal((await put("/api/admin/settings", { busy_allow_private: true, busy_enabled: true })).status, 200);
  assert.ok(slotHours().includes(10) && slotHours().includes(14));
  let r = await post("/api/admin/busy/test", { url: `${srvBase}/cal.ics?token=${SECRET}` });
  assert.deepEqual([r.json.ok, r.json.events], [true, 1]);
  r = await post("/api/admin/busy/test", { url: `${srvBase}/cal.ics?token=mauvais` });
  assert.equal(r.json.ok, false); assert.doesNotMatch(r.text, /LEAKME/);
  // rattaché à l'agenda A, via une redirection
  r = await addCal("/redirect", { label: "Perso", resource_id: resA.id });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.last_status, "ok"); assert.equal(r.json.last_count, 1);
  const calA = r.json.id;
  assert.equal(events(calA).length, 1);
  assert.equal(freeFor(resA.id, 10), null, "A occupé à 10 h");
  assert.ok(freeFor(resB.id, 10), "B libre à 10 h");
  assert.ok(slotHours().includes(10), "le service reste réservable via B");
  assert.equal(freeFor(resA.id, 11) && true, true, "11 h libre");
  // non rattaché : bloque tous les agendas
  r = await addCal("/c/all", { label: "Tous" });
  assert.equal(r.status, 201, r.text); assert.equal(r.json.resource_id, null);
  assert.equal(freeFor(resA.id, 14), null); assert.equal(freeFor(resB.id, 14), null);
  assert.ok(!slotHours().includes(14), "aucun créneau à 14 h");
  assert.throws(() => t.app.bookings.create({ actorType: "public" }, { serviceId: svc.id, start: at(14), name: "Zoé", email: "zoe@example.org" }, { notify: false }));
  // créneau publiquement invisible
  const pub = await t.api("GET", `/api/public/services/${svc.slug}/slots?from=${U.dateStr(day)}&days=1`);
  assert.ok(!pub.json.slots.some((s) => s.start === at(14)));
});

test("le secret de l'URL n'est jamais renvoyé ni journalisé ; stocké chiffré", async () => {
  const l = await busyList();
  const perso = l.items.find((x) => x.label === "Perso");
  assert.ok(perso.url_masked.includes("127.0.0.1") && !perso.url_masked.includes(SECRET) && !perso.url_masked.includes("cal.ics"));
  const dump = JSON.stringify(l) + (await get("/api/admin/settings")).text + (await get("/api/admin/audit?limit=500")).text + (await get("/api/admin/resources")).text;
  assert.doesNotMatch(dump, new RegExp(SECRET)); assert.doesNotMatch(dump, /url_enc/);
  const row = t.app.db.prepare("SELECT url_enc FROM calendars_external WHERE id=?").get(perso.id);
  assert.doesNotMatch(row.url_enc, new RegExp(SECRET));
  assert.match(U.decrypt(t.app.cfg.secret, row.url_enc), /\/redirect$/);
  const aud = (await get("/api/admin/audit?action=busy.&limit=100")).json.items;
  assert.ok(aud.some((a) => a.action === "busy.created"));
  assert.doesNotMatch(JSON.stringify(aud.map((a) => [a.detail, a.target_id, a.actor_label])), /127\.0\.0\.1|token=|http|cal\.ics/);
  const p = await patch("/api/admin/busy/calendars/" + perso.id, { label: "Perso 2" });
  assert.equal(p.status, 200); assert.doesNotMatch(p.text, new RegExp(SECRET)); assert.equal(p.json.label, "Perso 2");
});

test("redirection vers les métadonnées refusée, même avec (d) ; pas de corps d'erreur renvoyé", async () => {
  const r = await addCal("/to-meta", { label: "Piège" });
  assert.equal(r.status, 201, r.text); assert.equal(r.json.last_status, "error");
  assert.equal(r.json.last_error, "Adresse refusée."); assert.doesNotMatch(r.text, /LEAKME|169\.254/);
  for (const [p, re] of [["/html", /Format invalide/], ["/big", /volumineux/], ["/nulle-part", /HTTP 404/]]) {
    const x = await t.api("POST", "/api/admin/busy/test", { url: srvBase + p }, S);
    assert.equal(x.json.ok, false); assert.match(x.json.error, re); assert.doesNotMatch(x.text, /LEAKME/);
  }
  await t.api("DELETE", "/api/admin/busy/calendars/" + r.json.id, undefined, S);
});

test("erreur de synchro : le dernier cache est conservé, la réservation n'est pas bloquée, alerte si cache périmé", async () => {
  const items = (await busyList()).items; const perso = items.find((x) => x.label === "Perso 2");
  mode = "fail";
  let r = await post(`/api/admin/busy/calendars/${perso.id}/sync`);
  assert.equal(r.status, 200); assert.equal(r.json.last_status, "error"); assert.doesNotMatch(r.text, /LEAKME|erreur interne/);
  assert.equal(events(perso.id).length, 1, "cache conservé");
  assert.equal(freeFor(resA.id, 10), null, "toujours occupé d'après le cache");
  assert.equal((await busyList()).stale, 0);
  t.app.db.prepare("UPDATE calendars_external SET last_sync=? WHERE id=?").run(Date.now() - 4 * 3600000, perso.id); // > 3 × 1 h
  assert.equal((await busyList()).stale, 1); assert.equal((await busyList()).items.find((x) => x.id === perso.id).stale, true);
  t.app.db.prepare("UPDATE calendars_external SET last_sync=? WHERE id=?").run(Date.now() - 2 * 3600000, perso.id);
  assert.equal((await busyList()).stale, 0);
  assert.ok(slotHours().length > 0, "réservation possible malgré l'erreur");
  mode = "ok";
  r = await post(`/api/admin/busy/calendars/${perso.id}/sync`);
  assert.equal(r.json.last_status, "ok");
});

test("tâche périodique : échéance, anti-chevauchement", async () => {
  const id = (await busyList()).items.find((x) => x.label === "Perso 2").id;
  const row = () => t.app.db.prepare("SELECT last_attempt FROM calendars_external WHERE id=?").get(id).last_attempt;
  const before = row();
  assert.equal(await t.app.busy.tick(), 0, "rien d'échu");
  t.app.db.prepare("UPDATE calendars_external SET last_attempt=? WHERE id=?").run(Date.now() - 3 * 3600000, id);
  t.app.db.prepare("UPDATE calendars_external SET last_attempt=? WHERE id<>?").run(Date.now(), id);
  const [a, b] = await Promise.all([t.app.busy.tick(), t.app.busy.tick()]);
  assert.equal(a + b, 1, "un seul passage, l'autre est ignoré");
  assert.ok(row() > before - 1);
});

test("(a) désactivé : plus de blocage ni de synchro ; réactivation ; calendrier inactif ; suppression", async () => {
  await put("/api/admin/settings", { busy_enabled: false });
  assert.ok(freeFor(resA.id, 10) && freeFor(resB.id, 14), "import désactivé = aucun blocage");
  assert.equal(await t.app.busy.tick(), 0);
  await put("/api/admin/settings", { busy_enabled: true });
  assert.equal(freeFor(resA.id, 10), null);
  const items = (await busyList()).items; const all = items.find((x) => x.label === "Tous");
  assert.equal((await patch("/api/admin/busy/calendars/" + all.id, { active: false })).json.active, false);
  assert.ok(freeFor(resB.id, 14), "calendrier inactif ignoré");
  assert.equal((await t.api("DELETE", "/api/admin/busy/calendars/" + all.id, undefined, S)).status, 200);
  assert.equal(events(all.id).length, 0, "événements en cache supprimés");
  assert.equal((await patch("/api/admin/busy/calendars/9999", { label: "x" })).status, 404);
  assert.equal((await post("/api/admin/busy/calendars", { label: "x", url: `${srvBase}/c/all`, resource_id: 9999 })).status, 400);
});

test("suppression d'un agenda : ses calendriers externes sont supprimés (pas d'élargissement à tous)", async () => {
  const r = await post("/api/admin/busy/calendars", { label: "B", url: `${srvBase}/c/all`, resource_id: resB.id });
  assert.equal(r.status, 201);
  assert.equal((await t.api("DELETE", "/api/admin/resources/" + resB.id, undefined, S)).status, 200);
  assert.equal((await busyList()).items.some((x) => x.id === r.json.id), false);
});

test("jeton d'API : gestion réservée à la session web", async () => {
  const tk = (await post("/api/admin/tokens", { name: "ci", scopes: ["admin"] })).json.token;
  assert.equal((await t.api("GET", "/api/admin/busy", undefined, { token: tk })).status, 403);
  assert.equal((await t.api("PUT", "/api/admin/settings", { busy_allow_private: false }, { token: tk })).status, 403);
});
