"use strict";
const crypto = require("node:crypto");
const U = require("./util");
const P = require("./policies");
const { tx, num } = require("./db");
const MIN = 60000;
const REF_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newRef = () => Array.from(crypto.randomBytes(8), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join("");
const slugify = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "salle";

function make(app) {
  const { db, settings, slots, cfg } = app;
  const getService = db.prepare("SELECT * FROM services WHERE id=?");

  function visioFor(service, ref) {
    if (service.visio_mode === "link") return service.visio_url || "";
    if (service.visio_mode === "jitsi") {
      const room = slugify(service.name) + "-" + U.hmac(cfg.secret, "room:" + ref).slice(0, 14);
      return `${settings.get("jitsi_url")}/${room}`;
    }
    return "";
  }

  const qRids = db.prepare("SELECT resource_id FROM booking_resources WHERE booking_id=? ORDER BY resource_id");
  const ridsOf = (b) => { const r = qRids.all(b.id).map((x) => x.resource_id); return r.length ? r : b.resource_id != null ? [b.resource_id] : []; };
  const setRids = (id, rids) => { db.prepare("DELETE FROM booking_resources WHERE booking_id=?").run(id); for (const r of rids) db.prepare("INSERT OR IGNORE INTO booking_resources(booking_id,resource_id) VALUES(?,?)").run(id, r); };

  const qResName = db.prepare("SELECT name FROM resources WHERE id=?");
  function view(b, extra = {}) {
    if (!b) return null;
    const s = getService.get(b.service_id);
    // prestataire : seulement si le client l'a choisi lui-même (« sans préférence » : rien n'est affiché)
    const provider = b.resource_chosen && b.resource_id != null ? (qResName.get(b.resource_id) || {}).name || null : null;
    const seats = b.seats || 1;
    return {
      id: b.id, ref: b.ref, status: b.status, start: b.start_ts, end: b.end_ts, name: b.name, email: b.email, phone: b.phone,
      notes: b.notes, answers: JSON.parse(b.answers || "{}"), resource_id: b.resource_id, resource_ids: ridsOf(b), seats, total_cents: s ? s.price_cents * seats : 0, visio_url: b.visio_url, source: b.source,
      provider_name: provider, resource_chosen: !!b.resource_chosen, sms_consent: !!b.sms_consent, paid_at: b.paid_at || null, late_payment: !!b.late_payment, payment_expires_at: b.payment_expires_at || null, lang: b.lang || null, client_tz: b.client_tz || null, created_at: b.created_at, updated_at: b.updated_at, sequence: b.seq || 0, cancel_reason: b.cancel_reason,
      service: s ? { id: s.id, slug: s.slug, name: s.name, duration_min: s.duration_min, location: s.location, location_detail: s.location_detail, price_cents: s.price_cents, deposit_cents: s.deposit_cents || 0, currency: s.currency, max_seats: s.max_seats || 1, cancel_limit_hours: P.cancelLimitHours(s, settings) } : null,
      ...extra,
    };
  }

  function openCount(email) {
    return num(db.prepare("SELECT COUNT(*) c FROM bookings WHERE email=? COLLATE NOCASE AND status IN ('confirmed','pending_payment') AND start_ts > ?").get(email, Date.now()).c);
  }

  /** Crée une réservation. Retourne { booking, token }. */
  function create(ctx, input, opts = {}) {
    // Le service vient de la base (serviceId) ou d'un appel interne de confiance (opts.serviceRow) : jamais d'un objet fourni dans le corps de la requête.
    const service = opts.serviceRow || getService.get(Number.isInteger(+input.serviceId) ? +input.serviceId : -1);
    // jeton limité à des services : la restriction est appliquée ici, quel que soit l'appelant (REST, MCP)
    if (service && opts.allowedServices && !opts.allowedServices.includes(service.id)) throw new U.HttpError(404, "err.service_not_found");
    if (!service || !service.active) throw new U.HttpError(404, "err.service_not_found");
    const name = U.cleanStrict(input.name, 120, "err.name_too_long");
    if (name.length < 2) throw new U.HttpError(400, "err.name_required");
    const email0 = U.clean(input.email, 254).toLowerCase();
    if (!U.validEmail(email0)) throw new U.HttpError(400, "err.email_invalid");
    const email = U.asciiEmail(email0);
    const phone = U.cleanStrict(input.phone || "", 30, "err.phone_too_long");
    if (service.require_phone && !opts.force && phone.length < 6) throw new U.HttpError(400, phone ? "err.phone_invalid" : "err.phone_required");
    const notes = U.cleanStrict(input.notes || "", 2000, "err.notes_too_long");
    // consentement « message court » : enregistré seulement si la fonction est active ET le numéro est utilisable (sinon refus net)
    const smsConsent = input.smsConsent === true && settings.get("sms_enabled");
    if (smsConsent && !app.sms.normalizePhone(phone)) throw new U.HttpError(400, "err.sms_phone");
    const answers = {};
    const qs = JSON.parse(service.questions || "[]");
    for (const q of qs) {
      const v = U.clean(String((input.answers || {})[q.id] ?? ""), 1000);
      if (q.required && !v && !opts.force) throw new U.HttpError(400, "err.answer_required", undefined, { label: q.label });
      if (v && q.type === "select" && !opts.force && !(q.options || []).includes(v)) throw new U.HttpError(400, "err.answer_invalid", undefined, { label: q.label });
      if (v) answers[q.id] = v;
    }
    const start = Math.floor(+input.start);
    if (!Number.isFinite(start)) throw new U.HttpError(400, "err.slot_invalid");
    const lang = app.L.pick(input.lang), clientTz = typeof input.clientTz === "string" && input.clientTz.length <= 64 && U.validTz(input.clientTz) ? input.clientTz : null;
    const seats = input.seats === undefined || input.seats === null || input.seats === "" ? 1 : Number(input.seats);
    const maxSeats = Math.max(1, opts.force ? service.capacity : Math.min(service.max_seats || 1, service.capacity));
    if (!Number.isInteger(seats) || seats < 1) throw new U.HttpError(400, "err.seats_invalid");
    if (seats > maxSeats) throw new U.HttpError(400, maxSeats === 1 ? "err.seats_one" : "err.seats_max", undefined, { max: maxSeats });
    // paiement par lien externe : seules les réservations publiques attendent un paiement (admin et API confirment d'emblée)
    const pay = (opts.source || "public") === "public" && app.payment.payable(service);
    // choix explicite du prestataire : validé avant la transaction, puis imposé au calcul des créneaux (jamais d'autre agenda)
    const chosenRes = slots.hasChoice(input.provider) ? slots.provider(service, input.provider) : null;
    const result = tx(db, () => {
      if (!opts.force && settings.get("max_open_per_email") <= openCount(email)) throw new U.HttpError(429, "err.too_many_open");
      const hit = slots.check(service, start, { force: !!opts.force, ignoreNotice: !!opts.force, resourceId: chosenRes || (input.resourceId ? +input.resourceId : undefined), onlyResource: chosenRes || undefined, seats, now: opts.now, ignoreHold: opts.holdId });
      if (!hit) throw new U.HttpError(409, seats > 1 ? "err.seats_short" : "err.slot_taken");
      const ref = newRef();
      const token = U.rand(24);
      const end = start + service.duration_min * MIN;
      const now = Date.now();
      const r = db.prepare(`INSERT INTO bookings(ref,service_id,resource_id,start_ts,end_ts,block_start,block_end,status,name,email,phone,notes,answers,token_hash,visio_url,source,created_at,updated_at,ip,lang,client_tz,seats,payment_expires_at,token_enc,sms_consent,resource_chosen)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        ref, service.id, hit.resource_id, start, end, start - service.buffer_before * MIN, end + service.buffer_after * MIN, pay ? "pending_payment" : "confirmed",
        name, email, phone, notes, JSON.stringify(answers), U.sha256(token), visioFor(service, ref), opts.source || "public", now, now, ctx && ctx.ip || null, lang, clientTz, seats,
        pay ? app.payment.expiryFrom(now) : null, pay ? U.encrypt(cfg.secret, token) : null, smsConsent ? 1 : 0, chosenRes ? 1 : 0);
      const id = num(r.lastInsertRowid);
      setRids(id, hit.resource_ids || [hit.resource_id]);
      return { id, token };
    });
    const booking = view(db.prepare("SELECT * FROM bookings WHERE id=?").get(result.id));
    app.audit.log(ctx, "booking.created", { type: "booking", id: booking.id }, { ref: booking.ref, service: service.id, start, seats });
    app.hooks.emit("booking.created", { booking });
    app.waitlist.onBooked(db.prepare("SELECT * FROM bookings WHERE id=?").get(result.id), { offerId: opts.holdId, now: opts.now });
    if (opts.notify !== false) { if (pay) app.mail.bookingPending(booking, result.token); else app.mail.bookingConfirmation(booking, result.token); }
    return { booking, token: result.token };
  }

  function getById(id) { return view(db.prepare("SELECT * FROM bookings WHERE id=?").get(id)); }
  function rawByToken(token) {
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
    return db.prepare("SELECT * FROM bookings WHERE token_hash=?").get(U.sha256(token));
  }

  function cancel(ctx, id, reason = "", opts = {}) {
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (!b) throw new U.HttpError(404, "err.booking_not_found");
    if (b.status !== "confirmed" && b.status !== "pending_payment") throw new U.HttpError(409, "err.booking_inactive");
    if (opts.byClient) {
      if (b.start_ts < Date.now()) throw new U.HttpError(409, "err.booking_past");
      const limit = P.cancelLimitHours(getService.get(b.service_id), settings);
      if (limit && b.start_ts - Date.now() < limit * 3600000) throw new U.HttpError(403, "err.cancel_too_late", undefined, { limit });
    }
    db.prepare("UPDATE bookings SET status='cancelled', seq=seq+1, token_enc=NULL, cancelled_at=?, cancel_reason=?, updated_at=? WHERE id=?").run(Date.now(), U.clean(reason, 300), Date.now(), id);
    const v = getById(id);
    app.audit.log(ctx, "booking.cancelled", { type: "booking", id }, { ref: v.ref, by: opts.byClient ? "client" : opts.by || "staff", unpaid: b.status === "pending_payment" });
    app.hooks.emit("booking.cancelled", { booking: v });
    if (opts.notify !== false) app.mail.bookingCancelled(v, !!opts.byClient, { unpaid: b.status === "pending_payment" });
    app.waitlist.onFreed(b, { rids: ridsOf(b) });
    return v;
  }

  /** Agenda à conserver lors d'un déplacement : celui que le client a choisi (option encore active), sauf saisie forcée du professionnel. */
  function pinnedResource(b, service, opts = {}) {
    return b.resource_chosen && b.resource_id != null && service.client_choice && !opts.force ? b.resource_id : undefined;
  }

  function move(ctx, id, start, opts = {}) {
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (!b) throw new U.HttpError(404, "err.booking_not_found");
    if (b.status !== "confirmed" && b.status !== "pending_payment") throw new U.HttpError(409, "err.booking_inactive");
    const service = getService.get(b.service_id);
    start = Math.floor(+start);
    if (!Number.isFinite(start)) throw new U.HttpError(400, "err.slot_invalid");
    if (opts.byClient) {
      if (b.start_ts < Date.now()) throw new U.HttpError(409, "err.booking_past");
      const limit = P.cancelLimitHours(service, settings);
      if (limit && b.start_ts - Date.now() < limit * 3600000) throw new U.HttpError(403, "err.move_too_late", undefined, { limit });
    }
    if (start === b.start_ts) return getById(id); // même créneau : rien à faire, ni séquence ni courriel
    const oldRids = ridsOf(b);
    tx(db, () => {
      const pinned = pinnedResource(b, service, opts);
      const hit = slots.check(service, start, { force: !!opts.force, ignoreNotice: !!opts.force, ignoreBooking: id, seats: b.seats || 1, onlyResource: pinned });
      if (!hit) throw new U.HttpError(409, "err.slot_taken");
      const end = start + service.duration_min * MIN;
      db.prepare("UPDATE bookings SET seq=seq+1, start_ts=?,end_ts=?,block_start=?,block_end=?,resource_id=?,updated_at=? WHERE id=?")
        .run(start, end, start - service.buffer_before * MIN, end + service.buffer_after * MIN, hit.resource_id, Date.now(), id);
      setRids(id, hit.resource_ids || [hit.resource_id]);
      db.prepare("DELETE FROM reminders_sent WHERE booking_id=?").run(id);
    });
    const v = getById(id);
    app.audit.log(ctx, "booking.moved", { type: "booking", id }, { ref: v.ref, from: b.start_ts, to: start });
    app.hooks.emit("booking.moved", { booking: v, previous_start: b.start_ts });
    if (opts.notify !== false) app.mail.bookingMoved(v, opts.token, { unpaid: b.status === "pending_payment" });
    app.waitlist.onFreed(b, { rids: oldRids });
    return v;
  }

  const STATUSES = ["confirmed", "done", "noshow", "cancelled"];
  function setStatus(ctx, id, status) {
    if (!STATUSES.includes(status)) throw new U.HttpError(400, "err.status_invalid");
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (!b) throw new U.HttpError(404, "err.booking_not_found");
    if (status === "cancelled") return cancel(ctx, id, "", {});
    if (b.status === "pending_payment") {
      if (status === "confirmed") return app.payment.markPaid(ctx, id, { via: "admin" }).booking;
      throw new U.HttpError(409, "err.payment_pending");
    }
    if (status === "confirmed" && b.status !== "confirmed") {
      const service = getService.get(b.service_id);
      tx(db, () => {
        const hit = slots.check(service, b.start_ts, { force: true, ignoreBooking: id, seats: b.seats || 1 });
        if (!hit) throw new U.HttpError(409, "err.slot_retaken");
        db.prepare("UPDATE bookings SET resource_id=? WHERE id=?").run(hit.resource_id, id);
        setRids(id, hit.resource_ids || [hit.resource_id]);
      });
    }
    db.prepare("UPDATE bookings SET status=?, seq=seq+1, updated_at=? WHERE id=?").run(status, Date.now(), id);
    if (status === "confirmed" && b.status !== "confirmed") db.prepare("UPDATE bookings SET payment_expires_at=NULL, token_enc=NULL WHERE id=?").run(id);
    const v = getById(id);
    app.audit.log(ctx, "booking.status", { type: "booking", id }, { ref: v.ref, status });
    app.hooks.emit("booking.status", { booking: v });
    return v;
  }

  function update(ctx, id, patch) {
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (!b) throw new U.HttpError(404, "err.booking_not_found");
    const f = {};
    if (patch.name !== undefined) f.name = U.clean(patch.name, 120);
    if (patch.phone !== undefined) f.phone = U.clean(patch.phone, 30);
    if (patch.notes !== undefined) f.notes = U.clean(patch.notes, 2000);
    if (patch.email !== undefined) { if (!U.validEmail(patch.email)) throw new U.HttpError(400, "err.email_invalid"); f.email = patch.email.toLowerCase(); }
    const keys = Object.keys(f);
    if (keys.length) {
      db.prepare(`UPDATE bookings SET ${keys.map((k) => k + "=?").join(",")}, updated_at=? WHERE id=?`).run(...keys.map((k) => f[k]), Date.now(), id);
      app.audit.log(ctx, "booking.updated", { type: "booking", id }, { fields: keys });
    }
    return getById(id);
  }

  /* Filtres communs à list() et count() : statut (liste séparée par des virgules ou « active »), service, agenda, période, recherche (nom, e-mail, référence). */
  function filters(q, allowedServices) {
    const where = [], p = [];
    if (q.status) {
      const st = String(q.status).split(",").map((x) => (x.trim() === "active" ? ["confirmed", "pending_payment"] : x.trim())).flat().filter(Boolean);
      if (st.length) { where.push(`b.status IN (${st.map(() => "?").join(",")})`); p.push(...st); }
    }
    if (q.serviceId) { where.push("b.service_id=?"); p.push(+q.serviceId); }
    if (q.resourceId) { where.push("(b.resource_id=? OR EXISTS(SELECT 1 FROM booking_resources br WHERE br.booking_id=b.id AND br.resource_id=?))"); p.push(+q.resourceId, +q.resourceId); }
    if (q.from) { where.push("b.start_ts >= ?"); p.push(+q.from); }
    if (q.to) { where.push("b.start_ts < ?"); p.push(+q.to); }
    if (q.q) { where.push("(b.name LIKE ? ESCAPE '\\' OR b.email LIKE ? ESCAPE '\\' OR b.ref LIKE ? ESCAPE '\\')"); const l = "%" + String(q.q).replace(/[%_\\]/g, "\\$&") + "%"; p.push(l, l, l); }
    if (allowedServices) { where.push(`b.service_id IN (${allowedServices.map(() => "?").join(",") || "NULL"})`); p.push(...allowedServices); }
    return { sql: where.length ? "WHERE " + where.join(" AND ") : "", p };
  }
  function list(q = {}, allowedServices = null) {
    const { sql, p } = filters(q, allowedServices);
    const limit = Math.min(Math.max(+q.limit || 200, 1), 1000);
    const order = q.order === "desc" ? "DESC" : "ASC";
    const rows = db.prepare(`SELECT b.* FROM bookings b ${sql} ORDER BY b.start_ts ${order} LIMIT ? OFFSET ?`).all(...p, limit, Math.max(+q.offset || 0, 0));
    return rows.map((r) => view(r));
  }
  /** Nombre total de rendez-vous correspondant aux mêmes filtres que list(), hors limit et offset. */
  function count(q = {}, allowedServices = null) {
    const { sql, p } = filters(q, allowedServices);
    return Number(db.prepare(`SELECT COUNT(*) c FROM bookings b ${sql}`).get(...p).c);
  }

  function stats(from, to, allowedServices = null) {
    const tz = settings.get("tz");
    let rows = db.prepare("SELECT status,start_ts,service_id FROM bookings WHERE start_ts >= ? AND start_ts < ?").all(from, to);
    if (allowedServices) rows = rows.filter((r) => allowedServices.includes(r.service_id));
    const by = { confirmed: 0, pending_payment: 0, done: 0, noshow: 0, cancelled: 0 };
    const weekday = [0, 0, 0, 0, 0, 0, 0], hours = Array(24).fill(0), perService = {};
    for (const r of rows) {
      by[r.status] = (by[r.status] || 0) + 1;
      if (r.status === "cancelled") continue;
      const p = U.localParts(r.start_ts, tz);
      weekday[p.wd]++; hours[p.h]++;
      perService[r.service_id] = (perService[r.service_id] || 0) + 1;
    }
    const held = by.done + by.noshow;
    return { total: rows.length, ...by, noshow_rate: held ? +(by.noshow / held).toFixed(3) : 0, weekday, hours, per_service: perService };
  }

  return { setRids, ridsOf, pinnedResource, getService: (id) => getService.get(id), create, cancel, move, setStatus, update, list, count, view, getById, rawByToken, stats, openCount, visioFor };
}
module.exports = { make };
