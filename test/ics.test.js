"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./helper");
const smtp = require("../src/smtp");

const unfold = (s) => s.replace(/\r\n[ \t]/g, "");
const prop = (s, k) => { const m = new RegExp("^" + k + "[:;](.*)$", "m").exec(unfold(s)); return m && m[1]; };
const ctx = { actorType: "system" };

async function setup() {
  const t = await boot();
  const S = await t.session();
  await t.api("POST", "/api/admin/resources", { name: "A", availability: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, start: "00:00", end: "24:00" })) }, S);
  const name = "Séance; « très, longue » \\ avec accents éèà€ et un nom vraiment très long pour forcer le pliage des lignes";
  const svc = (await t.api("POST", "/api/admin/services", { name, duration_min: 30, min_notice_min: 0, location_detail: "Salle 2, étage 1; entrée B" }, S)).json;
  return { t, S, svc };
}
const slot = (n) => Math.ceil((Date.now() + 5 * 864e5) / 1800000) * 1800000 + n * 3600000;

test("ICS : création REQUEST, UID stable, SEQUENCE croissant au déplacement, CANCEL avec même UID", async () => {
  const { t, svc } = await setup();
  try {
    const { booking, token } = t.app.bookings.create(ctx, { serviceId: svc.id, start: slot(0), name: "Eve, \"E\"; Z", email: "eve@example.org" }, { force: true });
    const rows = () => t.app.db.prepare("SELECT ics, kind FROM outbox ORDER BY id").all();
    let [conf] = rows();
    assert.equal(conf.kind, "confirmation");
    assert.equal(prop(conf.ics, "METHOD"), "REQUEST");
    assert.equal(prop(conf.ics, "SEQUENCE"), "0");
    const uid = prop(conf.ics, "UID");
    assert.match(uid, new RegExp("^" + booking.ref + "@"));
    assert.match(conf.ics, /\r\nORGANIZER;/); assert.match(conf.ics, /\r\nATTENDEE;/);
    // téléchargement : mêmes UID/SEQUENCE, MIME avec method
    let r = await fetch(`${t.base}/booking/${token}/ics`);
    assert.match(r.headers.get("content-type"), /^text\/calendar; charset=utf-8; method=REQUEST$/);
    const dl = await r.text();
    assert.equal(prop(dl, "UID"), uid); assert.equal(prop(dl, "SEQUENCE"), "0");

    t.app.bookings.move(ctx, booking.id, slot(2), { force: true, token });
    t.app.bookings.move(ctx, booking.id, slot(4), { force: true, token });
    const moved = rows().filter((x) => x.kind === "moved");
    assert.deepEqual(moved.map((m) => prop(m.ics, "SEQUENCE")), ["1", "2"]);
    for (const m of moved) { assert.equal(prop(m.ics, "METHOD"), "REQUEST"); assert.equal(prop(m.ics, "UID"), uid); }

    t.app.bookings.cancel(ctx, booking.id, "raison");
    const c = rows().find((x) => x.kind === "cancellation");
    assert.equal(prop(c.ics, "METHOD"), "CANCEL");
    assert.equal(prop(c.ics, "UID"), uid);
    assert.equal(prop(c.ics, "STATUS"), "CANCELLED");
    assert.ok(+prop(c.ics, "SEQUENCE") > 2, "SEQUENCE supérieur à celui du dernier REQUEST");
    // stable : régénérer donne le même objet
    const v = t.app.bookings.getById(booking.id);
    assert.equal(t.app.mail.ics(v), t.app.mail.ics(v));
  } finally { await t.stop(); }
});

test("ICS : échappements, pliage à 75 octets, CRLF strict", async () => {
  const { t, svc } = await setup();
  try {
    t.app.bookings.create(ctx, { serviceId: svc.id, start: slot(0), name: "Eve", email: "eve@example.org" }, { force: true });
    const body = t.app.db.prepare("SELECT ics FROM outbox").get().ics;
    assert.ok(body.endsWith("\r\n")); assert.ok(!/(^|[^\r])\n/.test(body), "aucun LF nu");
    for (const l of body.split("\r\n")) assert.ok(Buffer.byteLength(l) <= 75, `ligne trop longue (${Buffer.byteLength(l)}) : ${l}`);
    assert.ok(/\r\n /.test(body), "au moins une ligne repliée");
    assert.ok(!body.includes("\uFFFD"), "aucun caractère UTF-8 coupé");
    const sum = prop(body, "SUMMARY");
    assert.match(sum, /Séance\\; « très\\, longue » \\\\ avec accents éèà€/);
    assert.match(prop(body, "LOCATION"), /^Salle 2\\, étage 1\\; entrée B$/);
    assert.match(unfold(body), /ATTENDEE;CN="Eve";/);
    // saut de ligne dans un champ → \n littéral
    const v = { ...t.app.bookings.getById(1), service: { name: "a\nb\r\nc", location: "onsite" } };
    assert.match(prop(t.app.mail.ics(v), "SUMMARY"), /^a\\nb\\nc /);
  } finally { await t.stop(); }
});

test("ICS : le flux d'abonnement reste METHOD:PUBLISH ; le courriel porte method= cohérent", async () => {
  const { t, S, svc } = await setup();
  try {
    t.app.bookings.create(ctx, { serviceId: svc.id, start: slot(0), name: "Eve", email: "eve@example.org" }, { force: true });
    const url = (await t.api("POST", "/api/admin/ical/regenerate", {}, S)).json;
    const feedUrl = url && url.ical_url;
    if (feedUrl) {
      const r = await fetch(feedUrl.replace(/^https?:\/\/[^/]+/, t.base));
      assert.match(r.headers.get("content-type"), /method=PUBLISH/);
      const f = await r.text();
      assert.equal(prop(f, "METHOD"), "PUBLISH"); assert.ok(!/ORGANIZER|ATTENDEE/.test(f)); assert.ok(f.includes("\r\nSEQUENCE:0\r\n"));
    }
    const feed = t.app.mail.icsFeed([t.app.bookings.getById(1)]);
    assert.equal(prop(feed, "METHOD"), "PUBLISH"); assert.equal((feed.match(/BEGIN:VCALENDAR/g) || []).length, 1);
    for (const method of ["REQUEST", "CANCEL", "PUBLISH"]) {
      const ics = t.app.mail.ics(t.app.bookings.getById(1), method);
      const msg = smtp.buildMessage({ from: "a@b.c", to: "x@y.z", subject: "s", body: "b", ics, host: "h" });
      assert.match(msg, new RegExp(`Content-Type: text/calendar; charset=utf-8; method=${method};`));
      assert.equal(prop(ics, "METHOD"), method);
    }
  } finally { await t.stop(); }
});
