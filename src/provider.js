"use strict";
// Choix du prestataire par le client : fiche publique d'un agenda (description + photo ronde facultative).
// La photo suit le principe du logo (src/brand.js) : octets magiques PNG/JPEG/WebP (jamais SVG ni GIF), stockée dans
// la base (colonne resources.photo), servie par une route publique avec nosniff + CSP, cache par empreinte.
const U = require("./util");
const { sniff } = require("./brand");

const MAX_BYTES = 256 * 1024;
const MAX_SIDE = 1024;
const MIMES = ["image/png", "image/jpeg", "image/webp"];

function make(app) {
  const { db } = app;
  const qMeta = db.prepare("SELECT id,active,photo_mime,photo_hash FROM resources WHERE id=?");
  const qPhoto = db.prepare("SELECT photo FROM resources WHERE id=?");

  const photoUrl = (r) => (r.photo_hash ? `/api/public/resources/${r.id}/photo?v=${r.photo_hash}` : null);

  /** Fiches publiques des agendas proposables pour un service (actifs et liés ; jamais pour les ressources combinées). */
  function providers(service) {
    if (!service.client_choice || service.require_all_resources) return [];
    return app.slots.resourcesFor(service).map((r) => ({ id: r.id, name: r.name, description: r.description || "", photo_url: photoUrl(r) }));
  }

  /** Valide et enregistre la photo d'un agenda ; renvoie les métadonnées (jamais le contenu). */
  function setPhoto(id, buf) {
    if (!qMeta.get(id)) throw new U.HttpError(404, "Ressource introuvable.");
    if (!Buffer.isBuffer(buf) || !buf.length) throw new U.HttpError(400, "Aucune image reçue.");
    if (buf.length > MAX_BYTES) throw new U.HttpError(413, "Image trop lourde : 256 Ko maximum.");
    const { mime, w, h } = sniff(buf, MAX_SIDE);
    if (!MIMES.includes(mime)) throw new U.HttpError(400, "Format non accepté pour une photo : utilisez PNG, JPEG ou WebP.");
    const hash = U.sha256(buf).slice(0, 16);
    db.prepare("UPDATE resources SET photo=?, photo_mime=?, photo_hash=? WHERE id=?").run(buf, mime, hash, id);
    return { hash, mime, w, h, size: buf.length };
  }
  function removePhoto(id) {
    const r = qMeta.get(id);
    if (!r) throw new U.HttpError(404, "Ressource introuvable.");
    db.prepare("UPDATE resources SET photo=NULL, photo_mime=NULL, photo_hash=NULL WHERE id=?").run(id);
    return !!r.photo_hash;
  }

  function register(router) {
    const A = (c, perm) => app.auth.need(c, perm);
    router.get("/api/public/resources/:id/photo", (c) => {
      const id = /^\d{1,12}$/.test(c.params.id) ? Number(c.params.id) : 0;
      const m = id ? qMeta.get(id) : null;
      // seules les photos d'agendas actifs sont publiques (l'agenda inactif et l'agenda sans photo répondent 404)
      if (!m || !m.active || !m.photo_hash) throw new U.HttpError(404, "err.not_found");
      const etag = '"' + m.photo_hash + '"';
      const hdr = {
        "content-type": m.photo_mime, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "cross-origin", etag,
        "cache-control": c.query.v === m.photo_hash ? "public, max-age=31536000, immutable" : "no-cache",
      };
      if (c.req.headers["if-none-match"] === etag) { c.res.writeHead(304, hdr); return c.res.end(); }
      const row = qPhoto.get(id);
      const buf = Buffer.from(row.photo);
      c.res.writeHead(200, { ...hdr, "content-length": buf.length });
      c.res.end(buf);
    });
    const limit = (c) => { if (!app.limiter.hit("resphoto:" + (c.user ? "u" + c.user.id : "t" + c.ip), 30, 600000)) throw new U.HttpError(429, "Trop d'envois, réessayez dans quelques minutes."); };
    router.put("/api/admin/resources/:id/photo", (c) => {
      const ctx = A(c, "config:write"); limit(c);
      const id = Number(c.params.id);
      const d = c.body && c.body.data;
      if (typeof d !== "string" || !d) throw new U.HttpError(400, "Aucune image reçue.");
      const b64 = d.replace(/^data:[^,]*;base64,/, "");
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new U.HttpError(400, "Encodage invalide (base64 attendu).");
      const r = setPhoto(id, Buffer.from(b64, "base64"));
      app.audit.log(ctx, "resource.photo_set", { type: "resource", id }, { mime: r.mime, size: r.size, width: r.w, height: r.h, hash: r.hash });
      c.json(200, { photo: { hash: r.hash, mime: r.mime, w: r.w, h: r.h, size: r.size }, photo_url: photoUrl({ id, photo_hash: r.hash }) });
    }, { bodyLimit: 400000 });
    router.delete("/api/admin/resources/:id/photo", (c) => {
      const ctx = A(c, "config:write"); limit(c);
      const id = Number(c.params.id);
      if (removePhoto(id)) app.audit.log(ctx, "resource.photo_removed", { type: "resource", id });
      c.json(200, { photo: null, photo_url: null });
    });
  }
  return { providers, setPhoto, removePhoto, photoUrl, register, MAX_BYTES, MAX_SIDE };
}
module.exports = { make, MAX_BYTES, MAX_SIDE };
