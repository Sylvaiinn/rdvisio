"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const http = require("node:http");
const { boot } = require("./helper");

test("SMTP : envoi authentifié avec pièce jointe .ics (serveur factice)", async () => {
  const got = { lines: [], data: "" };
  const srv = net.createServer((s) => {
    s.write("220 mock ESMTP\r\n");
    let inData = false, buf = "";
    s.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === ".") { inData = false; s.write("250 queued\r\n"); } else got.data += line + "\n"; continue; }
        got.lines.push(line);
        if (/^EHLO/.test(line)) s.write("250-mock\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH PLAIN/.test(line)) s.write("235 ok\r\n");
        else if (/^MAIL|^RCPT/.test(line)) s.write("250 ok\r\n");
        else if (line === "DATA") { inData = true; s.write("354 go\r\n"); }
        else if (line === "QUIT") { s.write("221 bye\r\n"); s.end(); }
      }
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { send, parseUrl } = require("../src/smtp");
  await send({ ...parseUrl(`smtp://user:p%40ss@127.0.0.1:${srv.address().port}?starttls=0`), from: "Cabinet <rdv@example.org>" }, { to: "client@example.org", subject: "Café — confirmation", body: "Bonjour é", ics: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" });
  srv.close();
  assert.ok(got.lines.some((l) => l === "AUTH PLAIN " + Buffer.from("\0user\0p@ss").toString("base64")));
  assert.ok(got.lines.includes("MAIL FROM:<rdv@example.org>") && got.lines.includes("RCPT TO:<client@example.org>"));
  assert.match(got.data, /Subject: =\?UTF-8\?B\?/);
  assert.match(got.data, /Content-Type: text\/calendar/);
});

test("file d'e-mails : envoi réel via le serveur factice, puis rappels", async () => {
  const sent = [];
  const srv = net.createServer((s) => {
    s.write("220 ok\r\n"); let inData = false, buf = "";
    s.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\r\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (inData) { if (l === ".") { inData = false; s.write("250 ok\r\n"); } else sent.push(l); continue; }
      if (/^EHLO/.test(l)) s.write("250 ok\r\n"); else if (l === "DATA") { inData = true; s.write("354 go\r\n"); } else if (l === "QUIT") { s.write("221 bye\r\n"); s.end(); } else s.write("250 ok\r\n"); } });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const t = await boot({ SMTP_URL: `smtp://127.0.0.1:${srv.address().port}?starttls=0`, SMTP_FROM: "rdv@example.org" });
  try {
    const S = await t.session();
    const res = (await t.api("POST", "/api/admin/resources", { name: "A", availability: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, start: "00:00", end: "24:00" })) }, S)).json;
    const svc = (await t.api("POST", "/api/admin/services", { name: "Court", duration_min: 30, min_notice_min: 0 }, S)).json;
    // un rendez-vous dans 90 min : le rappel « 2 h » est dû, pas celui de « 24 h » en plus
    const start = Math.ceil((Date.now() + 90 * 60000) / (30 * 60000)) * 30 * 60000;
    const r = await t.api("POST", "/api/admin/bookings", { serviceId: svc.id, start, name: "Eve", email: "eve@example.org", force: true }, S);
    assert.equal(r.status, 201, r.text);
    // réservé il y a 3 h (sinon : réservation tardive, aucun rappel, voir fix-srv.test.js)
    t.app.db.prepare("UPDATE bookings SET created_at=?, updated_at=?").run(Date.now() - 3 * 3600000, Date.now() - 3 * 3600000);
    t.app.mail.reminders();
    const reminders = t.app.db.prepare("SELECT * FROM outbox WHERE kind='reminder'").all();
    assert.equal(reminders.length, 1, "un seul rappel pour une réservation tardive");
    await t.app.mail.flush();
    const states = t.app.db.prepare("SELECT status, COUNT(*) c FROM outbox GROUP BY status").all();
    assert.deepEqual(states.map((x) => x.status), ["sent"]);
    assert.ok(sent.some((l) => /To: eve@example\.org/.test(l)));
    t.app.mail.reminders();
    assert.equal(t.app.db.prepare("SELECT COUNT(*) c FROM outbox WHERE kind='reminder'").get().c, 1, "pas de doublon de rappel");
    void res;
  } finally { await t.stop(); srv.close(); }
});

test("SSO OIDC : code + PKCE, rôle par groupe, refus hors groupe, état falsifié", async () => {
  const mock = { nonce: null, groups: ["rdv-admins"], sub: "abc-123", challenge: null };
  const idp = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"); const base = `http://127.0.0.1:${idp.address().port}`;
    const j = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (u.pathname === "/.well-known/openid-configuration") return j({ issuer: base, authorization_endpoint: base + "/authorize", token_endpoint: base + "/token", userinfo_endpoint: base + "/userinfo" });
    if (u.pathname === "/token") {
      let b = ""; req.on("data", (d) => b += d); req.on("end", () => {
        const p = new URLSearchParams(b);
        const crypto = require("node:crypto");
        if (crypto.createHash("sha256").update(p.get("code_verifier")).digest("base64url") !== mock.challenge) { res.writeHead(400); return res.end("{}"); }
        const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
        j({ access_token: "at", id_token: `${enc({ alg: "none" })}.${enc({ iss: base, aud: "cid", sub: mock.sub, nonce: mock.nonce, exp: Math.floor(Date.now() / 1000) + 600, email: "sso@example.org", email_verified: true, name: "Compte SSO" })}.x` });
      }); return;
    }
    if (u.pathname === "/userinfo") return j({ sub: mock.sub, email: "sso@example.org", name: "Compte SSO", groups: mock.groups });
    res.writeHead(404); res.end();
  });
  await new Promise((r) => idp.listen(0, "127.0.0.1", r));
  const issuer = `http://127.0.0.1:${idp.address().port}`;
  const t = await boot({ OIDC_ISSUER: issuer, OIDC_CLIENT_ID: "cid", OIDC_CLIENT_SECRET: "sec", OIDC_ADMIN_GROUP: "rdv-admins", OIDC_STAFF_GROUP: "rdv-staff" });
  try {
    const start = async () => {
      const r = await t.api("GET", "/auth/login");
      assert.equal(r.status, 302);
      const loc = new URL(r.headers.get("location"));
      assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
      mock.nonce = loc.searchParams.get("nonce"); mock.challenge = loc.searchParams.get("code_challenge");
      return { state: loc.searchParams.get("state"), cookie: r.headers.get("set-cookie").split(";")[0] };
    };
    // état falsifié
    let s = await start();
    let r = await t.api("GET", `/auth/callback?code=x&state=mauvais`, undefined, { cookie: s.cookie });
    assert.match(r.headers.get("location"), /auth_error=state/);
    // connexion réussie, rôle admin
    s = await start();
    r = await t.api("GET", `/auth/callback?code=x&state=${s.state}`, undefined, { cookie: s.cookie });
    assert.equal(r.headers.get("location"), "/admin", r.headers.get("location"));
    const cookies = r.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => c.startsWith("rdv_sid"));
    const me = await t.api("GET", "/api/admin/me", undefined, { cookie: cookies[0] });
    assert.equal(me.json.user.role, "admin"); assert.equal(me.json.user.sso, true);
    // rattachement par sub : un autre sub avec le même e-mail est refusé
    mock.sub = "autre-sub"; s = await start();
    r = await t.api("GET", `/auth/callback?code=x&state=${s.state}`, undefined, { cookie: s.cookie });
    assert.match(r.headers.get("location"), /auth_error=exists/);
    // hors groupe
    mock.sub = "abc-999"; mock.groups = ["autre"]; s = await start();
    r = await t.api("GET", `/auth/callback?code=x&state=${s.state}`, undefined, { cookie: s.cookie });
    assert.match(r.headers.get("location"), /auth_error=forbidden/);
  } finally { await t.stop(); idp.close(); }
});
