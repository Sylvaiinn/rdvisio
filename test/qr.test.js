"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("../public/qr.js");

test("QR : taille, motifs de repérage et déterminisme", () => {
  const uri = "otpauth://totp/Rdvisio:a%40b.fr?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Rdvisio&digits=6&period=30";
  const g = build(uri), n = g.length;
  assert.equal((n - 17) % 4, 0);
  assert.ok(n >= 25 && n <= 57);
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    assert.ok(g[r][c] && g[r][c + 6] && g[r + 6][c] && g[r + 3][c + 3] && !g[r + 1][c + 1]);
  }
  assert.deepEqual(build(uri), g);
  assert.throws(() => build("x".repeat(300)), /trop long/);
});
