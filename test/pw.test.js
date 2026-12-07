"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../src/util");
const { pwStrength, generatePassword } = require("../public/pw.js");

test("générateur : conforme à passwordProblem, classes garanties, sans ambigus (2000 tirages)", () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const p = generatePassword(20);
    seen.add(p);
    assert.equal(p.length, 20);
    assert.equal(U.passwordProblem(p), null);
    assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /[0-9]/); assert.match(p, /[^a-zA-Z0-9]/);
    assert.doesNotMatch(p, /[0O1lI]/);
  }
  assert.equal(seen.size, 2000);
});

test("générateur : répartition sans biais grossier", () => {
  const counts = {}; let total = 0;
  for (let i = 0; i < 4000; i++) for (const c of generatePassword(20)) { counts[c] = (counts[c] || 0) + 1; total++; }
  const lowers = Object.keys(counts).filter((c) => /[a-z]/.test(c));
  const mean = lowers.reduce((a, c) => a + counts[c], 0) / lowers.length;
  for (const c of lowers) assert.ok(Math.abs(counts[c] - mean) / mean < 0.15, c);
});

test("pwStrength : scores croissants", () => {
  const gen = generatePassword(20);
  const s = ["abc", "motdepasse2024", "Tr0ub4dor&3x", "le cheval bleu mange des pommes vertes 7", gen].map((p) => pwStrength(p).score);
  assert.equal(s[0], 0);
  assert.ok(s[1] <= 1, "motdepasse2024 faible");
  for (let i = 1; i < s.length; i++) assert.ok(s[i] >= s[i - 1], s.join());
  assert.ok(s[3] >= 3);
  assert.equal(s[4], 4);
  assert.ok(pwStrength("aaaaaaaaaaaa1").score <= 1);
  assert.ok(pwStrength("abcdefgh12345").score <= 1);
  const r = pwStrength(gen);
  assert.ok(r.label && r.color.startsWith("var(--pw-"));
  assert.equal(pwStrength("").score, 0);
});
