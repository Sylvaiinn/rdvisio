"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../src/util");

test("TOTP : vecteur RFC 6238", () => {
  const secret = U.b32enc(Buffer.from("12345678901234567890"));
  assert.equal(U.totpAt(secret, 59000), "287082");
  assert.equal(U.totpAt(secret, 1111111109000), "081804");
  assert.ok(U.totpVerify(secret, "287082", 59000));
  assert.ok(!U.totpVerify(secret, "000000", 59000));
});
test("mot de passe : hachage et politique", () => {
  const h = U.hashPassword("Correct-horse-9");
  assert.ok(U.verifyPassword("Correct-horse-9", h));
  assert.ok(!U.verifyPassword("autre", h));
  assert.ok(U.passwordProblem("court1"));
  assert.ok(U.passwordProblem("uniquementdeslettres"));
  assert.equal(U.passwordProblem("Un-mot-de-passe-42"), null);
});
test("chiffrement de secrets : aller-retour et altération", () => {
  const c = U.encrypt("k", "hello");
  assert.equal(U.decrypt("k", c), "hello");
  assert.throws(() => U.decrypt("autre", c));
});
test("fuseaux : heure d'été et d'hiver à Paris", () => {
  assert.equal(new Date(U.zonedToUtc(2026, 7, 1, 9, 0, "Europe/Paris")).toISOString(), "2026-07-01T07:00:00.000Z");
  assert.equal(new Date(U.zonedToUtc(2026, 12, 1, 9, 0, "Europe/Paris")).toISOString(), "2026-12-01T08:00:00.000Z");
  // jour du passage à l'heure d'été (29 mars 2026) : 09:00 locale = 07:00 UTC
  assert.equal(new Date(U.zonedToUtc(2026, 3, 29, 9, 0, "Europe/Paris")).toISOString(), "2026-03-29T07:00:00.000Z");
  assert.equal(new Date(U.zonedToUtc(2026, 3, 28, 9, 0, "Europe/Paris")).toISOString(), "2026-03-28T08:00:00.000Z");
  assert.deepEqual(U.localParts(Date.UTC(2026, 6, 1, 7, 0), "Europe/Paris").h, 9);
  assert.ok(U.validTz("America/Montreal") && !U.validTz("Mars/Olympus"));
});
test("dates : parse et addition", () => {
  assert.equal(U.parseDate("2026-02-30"), null);
  assert.deepEqual(U.addDays({ y: 2026, m: 12, d: 31 }, 1), { y: 2027, m: 1, d: 1 });
  assert.equal(U.weekdayOf({ y: 2026, m: 12, d: 7 }), 1);
});
test("CSV : neutralise l'injection de formule", () => {
  assert.equal(U.csvCell("=1+1"), "'=1+1");
  assert.equal(U.csvCell('a,"b"'), '"a,""b"""');
});
test("garde SSRF", async () => {
  const { privateIp, guard } = require("../src/hooks");
  assert.ok(privateIp("10.0.0.5") && privateIp("192.168.1.1") && privateIp("127.0.0.1") && privateIp("169.254.169.254") && privateIp("::1"));
  assert.ok(!privateIp("8.8.8.8"));
  await assert.rejects(guard("http://example.org/x", false));
  await assert.rejects(guard("https://127.0.0.1/x", false));
  await assert.rejects(guard("file:///etc/passwd", true));
});
