"use strict";
// Logo téléversé : stocké dans la table settings (clé « logo_upload », JSON avec l'image en base64), donc inclus
// dans les sauvegardes existantes, sans dossier de fichiers ni migration. Aucun redimensionnement (zéro dépendance).
const U = require("./util");

const MAX_BYTES = 512 * 1024;
const MAX_SIDE = 2048;
const KEY = "logo_upload";

/** Détecte le format par les octets magiques (jamais par l'extension ni le type annoncé) et lit les dimensions. */
function sniff(buf, maxSide = MAX_SIDE) {
  const bad = (msg) => { throw new U.HttpError(400, msg); };
  const head = buf.subarray(0, 512).toString("latin1").replace(/^\uFEFF/, "").trimStart().toLowerCase();
  if (head.startsWith("<svg") || head.startsWith("<?xml") || head.startsWith("<!doctype svg")) bad("Les images SVG sont refusées (elles peuvent contenir du script). Utilisez PNG, JPEG, WebP ou GIF.");
  if (buf.length < 24) bad("Fichier image invalide.");
  let mime, w, h;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    if (buf.toString("latin1", 12, 16) !== "IHDR") bad("Fichier PNG invalide.");
    mime = "image/png"; w = buf.readUInt32BE(16); h = buf.readUInt32BE(20);
  } else if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    mime = "image/jpeg";
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break; }
      i += 2 + len;
    }
  } else if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    mime = "image/webp";
    const kind = buf.toString("latin1", 12, 16);
    if (kind === "VP8X") { w = 1 + buf.readUIntLE(24, 3); h = 1 + buf.readUIntLE(27, 3); }
    else if (kind === "VP8 " && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) { w = buf.readUInt16LE(26) & 0x3fff; h = buf.readUInt16LE(28) & 0x3fff; }
    else if (kind === "VP8L" && buf[20] === 0x2f) { const v = buf.readUInt32LE(21); w = (v & 0x3fff) + 1; h = ((v >>> 14) & 0x3fff) + 1; }
  } else if (/^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) {
    mime = "image/gif"; w = buf.readUInt16LE(6); h = buf.readUInt16LE(8);
  } else bad("Format non reconnu : utilisez PNG, JPEG, WebP ou GIF.");
  if (!w || !h) bad("Dimensions de l'image illisibles : fichier invalide.");
  if (w > maxSide || h > maxSide) bad(`Image trop grande (${w} × ${h} px) : ${maxSide} px maximum de chaque côté.`);
  return { mime, w, h };
}

function make(app) {
  const { settings, cfg } = app;
  let cache = null; // { hash, buf, mime }
  const rec = () => settings.raw(KEY);
  const meta = () => { const r = rec(); return r ? { hash: r.hash, mime: r.mime, w: r.w, h: r.h, size: r.size } : null; };
  function image() {
    const r = rec();
    if (!r) { cache = null; return null; }
    if (!cache || cache.hash !== r.hash) cache = { hash: r.hash, mime: r.mime, buf: Buffer.from(r.data, "base64") };
    return cache;
  }
  /** Reçoit un Buffer, valide, enregistre et renvoie les métadonnées. */
  function set(buf) {
    if (!Buffer.isBuffer(buf) || !buf.length) throw new U.HttpError(400, "Aucune image reçue.");
    if (buf.length > MAX_BYTES) throw new U.HttpError(413, "Image trop lourde : 512 Ko maximum.");
    const { mime, w, h } = sniff(buf);
    const hash = U.sha256(buf).slice(0, 16);
    settings.put(KEY, { mime, w, h, size: buf.length, hash, data: buf.toString("base64") });
    cache = null;
    return { hash, mime, w, h, size: buf.length };
  }
  function remove() { const had = !!rec(); settings.del(KEY); cache = null; return had; }
  /** Logo effectif : téléversé s'il existe, sinon l'URL https saisie. `absolute` : URL absolue (courriels). */
  function logoUrl(absolute) {
    const m = meta();
    if (m) return (absolute ? cfg.publicUrl : "") + "/brand/logo?v=" + m.hash;
    return settings.get("logo_url") || "";
  }

  function register(router) {
    const A = (c, perm) => app.auth.need(c, perm);
    router.get("/brand/logo", (c) => {
      const img = image();
      if (!img) throw new U.HttpError(404, "err.not_found");
      const etag = '"' + img.hash + '"';
      const hdr = {
        "content-type": img.mime, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "cross-origin", etag,
        "cache-control": c.query.v === img.hash ? "public, max-age=31536000, immutable" : "no-cache",
      };
      if (c.req.headers["if-none-match"] === etag) { c.res.writeHead(304, hdr); return c.res.end(); }
      c.res.writeHead(200, { ...hdr, "content-length": img.buf.length });
      c.res.end(img.buf);
    });
    // Corps JSON { data: "<base64>" } : le serveur n'accepte que du JSON ; 512 Ko en base64 ≈ 700 Ko.
    router.put("/api/admin/brand/logo", (c) => {
      const ctx = A(c, "config:write");
      if (!app.limiter.hit("logo:" + (c.user ? "u" + c.user.id : "t" + c.ip), 20, 600000)) throw new U.HttpError(429, "Trop d'envois, réessayez dans quelques minutes.");
      const d = c.body && c.body.data;
      if (typeof d !== "string" || !d) throw new U.HttpError(400, "Aucune image reçue.");
      const b64 = d.replace(/^data:[^,]*;base64,/, "");
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new U.HttpError(400, "Encodage invalide (base64 attendu).");
      const r = set(Buffer.from(b64, "base64"));
      app.audit.log(ctx, "brand.logo_set", { type: "settings" }, { mime: r.mime, size: r.size, width: r.w, height: r.h, hash: r.hash });
      c.json(200, { logo: r, logo_url: logoUrl() });
    }, { bodyLimit: 720000 });
    router.delete("/api/admin/brand/logo", (c) => {
      const ctx = A(c, "config:write");
      if (!app.limiter.hit("logo:" + (c.user ? "u" + c.user.id : "t" + c.ip), 20, 600000)) throw new U.HttpError(429, "Trop d'envois, réessayez dans quelques minutes.");
      if (remove()) app.audit.log(ctx, "brand.logo_removed", { type: "settings" });
      c.json(200, { logo: null, logo_url: logoUrl() });
    });
  }
  return { set, remove, meta, image, logoUrl, register, MAX_BYTES, MAX_SIDE };
}
module.exports = { make, sniff, MAX_BYTES, MAX_SIDE };
