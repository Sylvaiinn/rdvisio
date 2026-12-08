"use strict";
// Liste d'attente v2.
//  - mode « all »   : à chaque place libérée, tous les inscrits du jour sont prévenus (comportement historique).
//  - mode « first » : seul le premier inscrit (ordre d'arrivée) reçoit la place ; elle lui est retenue
//                     `waitlist_hold_hours` heures via un lien personnel, puis proposée au suivant.
// Statuts : waiting (en attente) → offered (offerte) → converted (réservation faite) | expired (délai/jour passé) | unsubscribed (désinscrit).
// Une entrée n'est jamais supprimée silencieusement : seules la suppression manuelle (admin) et les purges RGPD retirent des lignes.
const U = require("./util");
const { num } = require("./db");
const HOUR = 3600000;
const STATUSES = ["waiting", "offered", "expired", "converted", "unsubscribed"];

function make(app) {
  const { db, settings, cfg } = app;
  const lc = (e) => String(e || "").trim().toLowerCase();
  const dateOf = (ms) => U.dateStr(U.localParts(ms, settings.get("tz")));
  const getService = db.prepare("SELECT * FROM services WHERE id=?");

  /** Jeton personnel (désinscription, offre) : dérivé du secret, rien à stocker. */
  const token = (id) => `${id}.${U.hmac(cfg.secret, "wl:" + id).slice(0, 32)}`;
  function byToken(t) {
    const m = /^(\d{1,12})\.([0-9a-f]{32})$/.exec(String(t || ""));
    if (!m || !U.safeEqual(m[2], U.hmac(cfg.secret, "wl:" + m[1]).slice(0, 32))) return null;
    return db.prepare("SELECT * FROM waitlist WHERE id=?").get(+m[1]) || null;
  }
  const row = (id) => db.prepare("SELECT * FROM waitlist WHERE id=?").get(id);
  const set = (id, f) => { const k = Object.keys(f); db.prepare(`UPDATE waitlist SET ${k.map((x) => x + "=?").join(",")} WHERE id=?`).run(...k.map((x) => f[x]), id); return row(id); };

  const qResName = db.prepare("SELECT name FROM resources WHERE id=?");
  const providerName = (w) => (w.resource_id != null ? (qResName.get(w.resource_id) || {}).name || null : null);
  /** Une place libérée sur ces agendas concerne l'inscrit s'il n'a pas de préférence ou si c'est l'agenda qu'il a choisi. */
  const matches = (w, rids) => w.resource_id == null || (rids || []).includes(w.resource_id);

  function view(w) {
    const sv = getService.get(w.service_id);
    return { id: w.id, service_id: w.service_id, service: sv ? sv.name : null, date: w.date, name: w.name, email: w.email, seats: w.seats || 1, status: w.status,
      resource_id: w.resource_id ?? null, provider_name: providerName(w), created_at: w.created_at, notified_at: w.notified_at, offered_at: w.offered_at, expires_at: w.expires_at, slot_start: w.slot_start, resolved_at: w.resolved_at, booking_id: w.booking_id };
  }
  const event = (name, w) => { try { app.hooks.emit(name, { waitlist: view(w) }); } catch { /* webhooks facultatifs */ } };

  /** Inscription. Retourne { entry, created }. */
  function join(ctx, service, { date, name, email, seats = 1, lang, provider }) {
    email = lc(email); name = U.cleanStrict(name, 120, "err.name_too_long");
    if (!U.validEmail(email) || name.length < 2 || !U.parseDate(date)) throw new U.HttpError(400, "err.invalid_info");
    email = U.asciiEmail(email);
    if (date < dateOf(Date.now())) throw new U.HttpError(400, "err.waitlist_past");
    seats = Number(seats || 1);
    const maxSeats = Math.max(1, Math.min(service.max_seats || 1, service.capacity || 1));
    if (!Number.isInteger(seats) || seats < 1 || seats > maxSeats) throw new U.HttpError(400, "err.seats_invalid");
    const resId = app.slots.hasChoice(provider) ? app.slots.provider(service, provider) : null;
    // la liste d'attente ne concerne que les jours complets (aucun créneau libre pour ce nombre de places, au moins un créneau pris)
    const day = app.slots.getAllSlots(service, date, 1, { seats, onlyResource: resId || undefined });
    if (day.free.length || !day.full.length) throw new U.HttpError(400, "err.waitlist_not_full");
    const dup = db.prepare("SELECT * FROM waitlist WHERE service_id=? AND date=? AND email=? COLLATE NOCASE AND resource_id IS ? AND (status='waiting' OR (status='offered' AND expires_at IS NOT NULL))").get(service.id, date, email, resId);
    if (dup) return { entry: dup, created: false };
    const r = db.prepare("INSERT INTO waitlist(service_id,date,name,email,created_at,seats,status,lang,resource_id) VALUES(?,?,?,?,?,?,'waiting',?,?)").run(service.id, date, name, email, Date.now(), seats, app.L.pick(lang), resId);
    const entry = row(num(r.lastInsertRowid));
    app.audit.log(ctx, "waitlist.joined", { type: "service", id: service.id }, { date, seats, entry: entry.id, resource: resId });
    app.mail.waitlistMail(entry, service, "joined", { link: `${cfg.publicUrl}/waitlist/${token(entry.id)}` });
    event("waitlist.joined", entry);
    return { entry, created: true };
  }

  function offer(w, service, slot, now, holdUntil) {
    const f = { status: "offered", offered_at: now, notified_at: now };
    if (slot) {
      Object.assign(f, { expires_at: holdUntil, slot_start: slot.start_ts, slot_end: slot.end_ts, block_start: slot.block_start, block_end: slot.block_end, hold_resources: JSON.stringify(w.resource_id != null ? [w.resource_id] : slot.rids || []), seats: slot.seats });
    } else Object.assign(f, { expires_at: null, slot_start: null, slot_end: null, block_start: null, block_end: null, hold_resources: null, resolved_at: null });
    const nw = set(w.id, f);
    app.mail.waitlistMail(nw, service, "offered", { link: `${cfg.publicUrl}/book/${service.slug}?date=${nw.date}${slot ? "&offer=" + token(nw.id) : ""}${nw.resource_id != null ? "&resource=" + nw.resource_id : ""}`, until: slot ? holdUntil : null, unsub: `${cfg.publicUrl}/waitlist/${token(nw.id)}` });
    event("waitlist.offered", nw);
    return nw;
  }

  /** Mode « first » : propose `count` places du créneau `slot` aux premiers inscrits en attente du jour. */
  function offerSlot(slot, serviceId, date, count, now) {
    // seuls les inscrits dont l'agenda choisi correspond (ou sans préférence) sont concernés
    const service = getService.get(serviceId);
    if (!service) return [];
    const hold = Math.max(1, +settings.get("waitlist_hold_hours") || 24) * HOUR;
    const until = Math.min(now + hold, slot.start_ts);
    if (until <= now) return [];
    const out = [];
    let remaining = count;
    const rows = db.prepare("SELECT * FROM waitlist WHERE service_id=? AND date=? AND status='waiting' ORDER BY created_at, id").all(serviceId, date).filter((w) => matches(w, slot.rids));
    for (const w of rows) {
      if (remaining <= 0) break;
      const seats = Math.min(w.seats || 1, remaining);
      out.push(offer(w, service, { ...slot, seats }, now, until));
      remaining -= seats;
    }
    return out;
  }

  /** Une place vient de se libérer (annulation ou report d'une réservation `raw`). */
  function onFreed(raw, { rids, now = Date.now() } = {}) {
    if (!rids) rids = raw.resource_id != null ? [raw.resource_id] : [];
    if (!settings.get("waitlist_enabled")) return [];
    const date = dateOf(raw.start_ts);
    if (settings.get("waitlist_mode") === "first") {
      return offerSlot({ start_ts: raw.start_ts, end_ts: raw.end_ts, block_start: raw.block_start, block_end: raw.block_end, rids: rids || [] }, raw.service_id, date, raw.seats || 1, now);
    }
    const service = getService.get(raw.service_id);
    const rows = db.prepare("SELECT * FROM waitlist WHERE service_id=? AND date=? AND status='waiting' ORDER BY created_at, id").all(raw.service_id, date).filter((w) => matches(w, rids));
    return rows.map((w) => offer(w, service, null, now, null));
  }

  /** Libère les places retenues d'une entrée (désinscription, suppression, expiration) et les propose au suivant. */
  function releaseHold(w, now) {
    if (settings.get("waitlist_mode") !== "first" || !settings.get("waitlist_enabled") || w.slot_start == null) return [];
    return offerSlot({ start_ts: w.slot_start, end_ts: w.slot_end, block_start: w.block_start, block_end: w.block_end, rids: JSON.parse(w.hold_resources || "[]") }, w.service_id, w.date, w.seats || 1, now);
  }

  /** Tâche périodique : offres expirées → statut « expired » + proposition au suivant ; jours passés → « expired ». */
  function sweep(now = Date.now()) {
    const out = { expired: 0, reoffered: 0, past: 0 };
    for (const w of db.prepare("SELECT * FROM waitlist WHERE status='offered' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id").all(now)) {
      const nw = set(w.id, { status: "expired", resolved_at: now });
      out.expired++;
      const sv = getService.get(w.service_id);
      if (sv) app.mail.waitlistMail(nw, sv, "expired", { unsub: `${cfg.publicUrl}/waitlist/${token(nw.id)}` });
      app.audit.log({ actorType: "system" }, "waitlist.expired", { type: "service", id: w.service_id }, { entry: w.id });
      event("waitlist.expired", nw);
      out.reoffered += releaseHold(w, now).length;
    }
    const today = U.dateStr(U.localParts(now, settings.get("tz")));
    out.past = num(db.prepare("UPDATE waitlist SET status='expired', resolved_at=? WHERE status IN ('waiting','offered') AND date < ?").run(now, today).changes);
    return out;
  }

  /** Une réservation vient d'être créée : les entrées correspondantes passent en « converted ». */
  function onBooked(b, { offerId, now = Date.now() } = {}) {
    const date = dateOf(b.start_ts);
    const rows = db.prepare("SELECT * FROM waitlist WHERE status IN ('waiting','offered') AND ((service_id=? AND date=? AND email=? COLLATE NOCASE) OR id=?)").all(b.service_id, date, b.email, offerId || 0);
    for (const w of rows) { const nw = set(w.id, { status: "converted", resolved_at: now, booking_id: b.id }); event("waitlist.converted", nw); }
    return rows.length;
  }

  /** Offre personnelle valide (lien reçu par courriel) → entrée, sinon erreur explicite. */
  function holdFor(tok, now = Date.now()) {
    const w = byToken(tok);
    if (!w) throw new U.HttpError(404, "err.offer_unknown");
    if (w.status === "converted") throw new U.HttpError(410, "err.offer_converted");
    if (w.status !== "offered" || w.expires_at == null || w.expires_at <= now) throw new U.HttpError(410, "err.offer_expired");
    return w;
  }

  function unsubscribe(tok, now = Date.now()) {
    const w = byToken(tok);
    if (!w) throw new U.HttpError(404, "err.link_unknown");
    if (w.status === "waiting" || w.status === "offered") {
      const nw = set(w.id, { status: "unsubscribed", resolved_at: now });
      app.audit.log({ actorType: "public", label: w.email }, "waitlist.unsubscribed", { type: "service", id: w.service_id }, { entry: w.id });
      if (w.status === "offered" && w.expires_at != null && w.expires_at > now) releaseHold(w, now);
      return view(nw);
    }
    return view(w);
  }

  /* ---------- administration ---------- */
  function list(q = {}, allowedServices = null) {
    const where = [], p = [];
    if (q.status) { if (!STATUSES.includes(q.status)) throw new U.HttpError(400, "Statut invalide."); where.push("w.status=?"); p.push(q.status); }
    if (q.serviceId) { where.push("w.service_id=?"); p.push(+q.serviceId); }
    if (q.date) { where.push("w.date=?"); p.push(String(q.date)); }
    if (q.from) { where.push("w.date>=?"); p.push(String(q.from)); }
    if (q.to) { where.push("w.date<=?"); p.push(String(q.to)); }
    if (allowedServices) { where.push(`w.service_id IN (${allowedServices.map(() => "?").join(",") || "NULL"})`); p.push(...allowedServices); }
    const limit = Math.min(Math.max(+q.limit || 200, 1), 1000);
    const rows = db.prepare(`SELECT w.* FROM waitlist w ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY w.date, w.created_at, w.id LIMIT ? OFFSET ?`).all(...p, limit, Math.max(+q.offset || 0, 0));
    const counts = {};
    for (const x of db.prepare(`SELECT w.status, COUNT(*) c FROM waitlist w ${where.length ? "WHERE " + where.join(" AND ") : ""} GROUP BY w.status`).all(...p)) counts[x.status] = num(x.c);
    return { items: rows.map(view), counts };
  }

  function remove(ctx, id, now = Date.now()) {
    const w = row(id);
    if (!w) throw new U.HttpError(404, "Entrée introuvable.");
    db.prepare("DELETE FROM waitlist WHERE id=?").run(id);
    app.audit.log(ctx, "waitlist.deleted", { type: "service", id: w.service_id }, { entry: id, status: w.status, date: w.date });
    if (w.status === "offered" && w.expires_at != null && w.expires_at > now) releaseHold(w, now);
    return { deleted: true };
  }

  /** Notification manuelle. En mode « first », `start` (créneau libre) permet de retenir la place pour cette personne. */
  function notify(ctx, id, { start, now = Date.now() } = {}) {
    const w = row(id);
    if (!w) throw new U.HttpError(404, "Entrée introuvable.");
    if (w.status === "converted") throw new U.HttpError(409, "Cette entrée a déjà été convertie en réservation.");
    const service = getService.get(w.service_id);
    if (!service) throw new U.HttpError(404, "Service introuvable.");
    let slot = null, until = null;
    if (start !== undefined && start !== null && start !== "") {
      start = Math.floor(+start);
      const hit = Number.isFinite(start) && app.slots.check(service, start, { seats: w.seats || 1, now, ignoreNotice: true, ignoreHold: w.id, onlyResource: w.resource_id != null && service.client_choice ? w.resource_id : undefined });
      if (!hit) throw new U.HttpError(409, "Ce créneau n'est pas libre.");
      const end = start + service.duration_min * 60000;
      slot = { start_ts: start, end_ts: end, block_start: start - service.buffer_before * 60000, block_end: end + service.buffer_after * 60000, rids: hit.resource_ids || [hit.resource_id], seats: w.seats || 1 };
      until = Math.min(now + Math.max(1, +settings.get("waitlist_hold_hours") || 24) * HOUR, start);
      if (until <= now) throw new U.HttpError(409, "Ce créneau est déjà passé.");
    }
    const nw = offer(w, service, slot, now, until);
    app.audit.log(ctx, "waitlist.notified", { type: "service", id: w.service_id }, { entry: id, held: !!slot });
    return view(nw);
  }

  return { join, onFreed, sweep, onBooked, holdFor, unsubscribe, byToken, token, list, remove, notify, view, STATUSES };
}
module.exports = { make, STATUSES };
