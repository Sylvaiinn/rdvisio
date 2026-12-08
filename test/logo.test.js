"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { boot } = require("./helper");
const { sniff } = require("../src/brand");

let t, S;
const crc = (b) => { let c, x = ~0; for (const v of b) { c = (x ^ v) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; x = (x >>> 8) ^ c; } return ~x >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(w = 8, h = 8, rgb = [15, 107, 91]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: Math.min(w, 64) }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: Math.min(h, 64) }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const gif = (w = 4, h = 3) => { const b = Buffer.alloc(32); b.write("GIF89a"); b.writeUInt16LE(w, 6); b.writeUInt16LE(h, 8); return b; };
const jpeg = (w = 20, h = 10) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]), Buffer.from([0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]), Buffer.alloc(16)]);
const webpX = (w = 30, h = 12) => { const b = Buffer.alloc(40); b.write("RIFF"); b.writeUInt32LE(32, 4); b.write("WEBPVP8X", 8); b.writeUInt32LE(10, 16); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); return b; };
const webpL = (w = 16, h = 9) => { const b = Buffer.alloc(40); b.write("RIFF"); b.writeUInt32LE(32, 4); b.write("WEBPVP8L", 8); b[20] = 0x2f; b.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 21); return b; };
const webpLossy = (w = 17, h = 11) => { const b = Buffer.alloc(40); b.write("RIFF"); b.write("WEBPVP8 ", 8); b[23] = 0x9d; b[24] = 1; b[25] = 0x2a; b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28); return b; };
const put = (buf, s = S, o = {}) => t.api("PUT", "/api/admin/brand/logo", { data: buf.toString("base64") }, s, o);
const del = (s = S) => t.api("DELETE", "/api/admin/brand/logo", undefined, s);
const pub = (p = "/brand/logo", h = {}) => fetch(t.base + p, { headers: h });

test.before(async () => { t = await boot(); S = await t.session(); });
test.after(async () => { await t.stop(); });

test("formats valides : PNG, JPEG, WebP (3 variantes), GIF, dimensions lues", () => {
  assert.deepEqual(sniff(png(12, 7)), { mime: "image/png", w: 12, h: 7 });
  assert.deepEqual(sniff(jpeg(20, 10)), { mime: "image/jpeg", w: 20, h: 10 });
  assert.deepEqual(sniff(webpX(30, 12)), { mime: "image/webp", w: 30, h: 12 });
  assert.deepEqual(sniff(webpL(16, 9)), { mime: "image/webp", w: 16, h: 9 });
  assert.deepEqual(sniff(webpLossy(17, 11)), { mime: "image/webp", w: 17, h: 11 });
  assert.deepEqual(sniff(gif(4, 3)), { mime: "image/gif", w: 4, h: 3 });
});

test("route publique : 404 sans logo", async () => {
  const r = await pub(); assert.equal(r.status, 404);
  const cfg = await t.api("GET", "/api/public/config"); assert.equal(cfg.json.logo_url, "");
});

test("refus : SVG, faux PNG, texte, trop gros, dimension excessive, base64 invalide", async () => {
  const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  let r = await put(svg); assert.equal(r.status, 400); assert.match(r.json.error, /SVG/);
  r = await put(Buffer.from("  \n<svg onload=alert(1)></svg>" + " ".repeat(30))); assert.equal(r.status, 400); assert.match(r.json.error, /SVG/);
  // faux PNG : l'annonce (data URL, nom) ne compte pas, seuls les octets comptent
  r = await t.api("PUT", "/api/admin/brand/logo", { data: "data:image/png;base64," + Buffer.from("MZ" + "x".repeat(100)).toString("base64"), filename: "logo.png" }, S);
  assert.equal(r.status, 400);
  r = await put(Buffer.concat([Buffer.from("GIF89b"), Buffer.alloc(30)])); assert.equal(r.status, 400);
  r = await put(Buffer.alloc(512 * 1024 + 1, 1)); assert.equal(r.status, 413);
  r = await put(png(2049, 10)); assert.equal(r.status, 400); assert.match(r.json.error, /2048/);
  r = await put(jpeg(10, 3000)); assert.equal(r.status, 400);
  r = await t.api("PUT", "/api/admin/brand/logo", { data: "pas du base64 !!" }, S); assert.equal(r.status, 400);
  r = await t.api("PUT", "/api/admin/brand/logo", {}, S); assert.equal(r.status, 400);
  assert.equal((await pub()).status, 404);
});

test("envoi valide, service public (en-têtes, cache par empreinte, ETag), config et logo effectif", async () => {
  const img = png(40, 20);
  const r = await put(img); assert.equal(r.status, 200);
  assert.equal(r.json.logo.mime, "image/png"); assert.equal(r.json.logo.w, 40);
  const v = r.json.logo.hash;
  assert.equal(r.json.logo_url, "/brand/logo?v=" + v);
  const g = await pub("/brand/logo?v=" + v);
  assert.equal(g.status, 200);
  assert.equal(g.headers.get("content-type"), "image/png");
  assert.equal(g.headers.get("x-content-type-options"), "nosniff");
  assert.match(g.headers.get("content-security-policy"), /^default-src 'none'/);
  assert.match(g.headers.get("cache-control"), /max-age=31536000.*immutable/);
  assert.deepEqual(Buffer.from(await g.arrayBuffer()), img);
  assert.doesNotMatch((await pub("/brand/logo?v=autre")).headers.get("cache-control"), /immutable/);
  assert.doesNotMatch((await pub()).headers.get("cache-control"), /immutable/);
  assert.equal((await pub("/brand/logo", { "if-none-match": g.headers.get("etag") })).status, 304);
  assert.equal((await t.api("GET", "/api/public/config")).json.logo_url, "/brand/logo?v=" + v);
  // remplacement : nouvelle empreinte
  const r2 = await put(gif()); assert.notEqual(r2.json.logo.hash, v);
  assert.equal((await pub()).headers.get("content-type"), "image/gif");
  assert.equal((await t.api("GET", "/api/admin/settings", undefined, S)).json.logo_upload.mime, "image/gif");
});

test("l'URL https reste acceptée ; le logo téléversé a priorité, sinon l'URL ; courriel en URL absolue", async () => {
  let r = await t.api("PUT", "/api/admin/settings", { logo_url: "https://exemple.org/logo.png" }, S); assert.equal(r.status, 200);
  assert.equal((await t.api("PUT", "/api/admin/settings", { logo_url: "http://exemple.org/l.png" }, S)).status, 400);
  assert.equal((await t.api("PUT", "/api/admin/settings", { logo_url: "javascript:alert(1)" }, S)).status, 400);
  const up = (await t.api("GET", "/api/admin/settings", undefined, S)).json.logo_upload;
  assert.equal((await t.api("GET", "/api/public/config")).json.logo_url, "/brand/logo?v=" + up.hash);
  // courriel HTML : URL absolue, pas de pièce jointe ni de data:/cid:
  const E = require("../src/emailtpl");
  const logoUrl = t.app.brand.logoUrl(true);
  assert.equal(logoUrl, t.base + "/brand/logo?v=" + up.hash);
  const html = E.renderHtml({ layout: "sobre", lang: "fr", brand: "X", color: "#112233", logoUrl, subject: "s", blocks: [{ html: "<p>x</p>" }], actions: [], footer: "" });
  assert.ok(html.includes(`src="${logoUrl}"`)); assert.doesNotMatch(html, /cid:|src="data:/);
  // suppression : retour à l'URL https
  r = await del(); assert.equal(r.status, 200); assert.equal(r.json.logo_url, "https://exemple.org/logo.png");
  assert.equal((await pub()).status, 404);
  assert.equal((await t.api("GET", "/api/public/config")).json.logo_url, "https://exemple.org/logo.png");
  assert.equal(t.app.brand.logoUrl(true), "https://exemple.org/logo.png");
  await t.api("PUT", "/api/admin/settings", { logo_url: "" }, S);
});

test("audit sans contenu ; suppression à vide non journalisée ; stockage dans la base", async () => {
  await del(); // déjà vide
  const img = png(9, 9, [200, 10, 10]);
  await put(img); await del();
  const rows = t.app.db.prepare("SELECT action, detail FROM audit WHERE action LIKE 'brand.%' ORDER BY id").all();
  const acts = rows.map((x) => x.action);
  assert.ok(acts.includes("brand.logo_set") && acts.includes("brand.logo_removed"));
  assert.equal(acts.filter((a) => a === "brand.logo_removed").length, 2); // un du test précédent, un ici : la suppression à vide n'est pas journalisée
  const all = JSON.stringify(t.app.db.prepare("SELECT * FROM audit").all());
  assert.ok(!all.includes(img.toString("base64").slice(0, 40)));
  assert.ok(JSON.parse(rows.find((x) => x.action === "brand.logo_set").detail).size > 0);
  await put(img); // stocké dans settings : inclus dans les sauvegardes
  assert.ok(t.app.db.prepare("SELECT 1 FROM settings WHERE key='logo_upload'").get());
  assert.equal(t.app.settings.all().logo_upload, undefined);
  await del();
});

test("droits : staff refusé, sans session refusé, CSRF exigé, jeton config:write accepté, jeton lecture refusé", async () => {
  const mk = await t.api("POST", "/api/admin/users", { email: "staff@example.org", name: "Staff", role: "staff", password: "Un-mot-de-passe-solide-43" }, S);
  assert.equal(mk.status, 201);
  const ST = await t.session("staff@example.org", "Un-mot-de-passe-solide-43");
  assert.equal((await put(png(), ST)).status, 403);
  assert.equal((await del(ST)).status, 403);
  assert.equal((await t.api("PUT", "/api/admin/brand/logo", { data: png().toString("base64") })).status, 401);
  assert.equal((await t.api("PUT", "/api/admin/brand/logo", { data: png().toString("base64") }, { cookie: S.cookie, csrf: "faux" })).status, 403);
  const ro = (await t.api("POST", "/api/admin/tokens", { name: "ro", scopes: ["read"] }, S)).json.token;
  const rw = (await t.api("POST", "/api/admin/tokens", { name: "cfg", scopes: ["admin"] }, S)).json.token;
  const body = { data: png().toString("base64") };
  assert.equal((await t.api("PUT", "/api/admin/brand/logo", body, { token: ro })).status, 403);
  assert.equal((await t.api("PUT", "/api/admin/brand/logo", body, { token: rw })).status, 200);
  assert.equal((await t.api("DELETE", "/api/admin/brand/logo", undefined, { token: rw })).status, 200);
});

test("limitation de débit", async () => {
  let last;
  for (let i = 0; i < 25; i++) { last = await put(png(3, 3)); if (last.status === 429) break; }
  assert.equal(last.status, 429);
});
