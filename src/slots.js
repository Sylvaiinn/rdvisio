"use strict";
const U = require("./util");
const P = require("./policies");
const MIN = 60000;

function make(db, settings) {
  const closures = require("./closures").make(db, settings);
  const qRes = db.prepare("SELECT r.* FROM resources r WHERE r.active=1 AND (EXISTS(SELECT 1 FROM service_resources sr WHERE sr.service_id=? AND sr.resource_id=r.id) OR NOT EXISTS(SELECT 1 FROM service_resources WHERE service_id=?)) ORDER BY r.priority, r.position, r.id");
  const qLinked = db.prepare("SELECT COUNT(*) c FROM service_resources WHERE service_id=?");
  const qAvail = db.prepare("SELECT weekday,start_min,end_min FROM availability WHERE resource_id=?");
  const qExc = db.prepare("SELECT resource_id,start_ts,end_ts FROM exceptions WHERE end_ts > ? AND start_ts < ?");
  const qExt = db.prepare("SELECT c.resource_id, e.start_ts, e.end_ts FROM external_events e JOIN calendars_external c ON c.id=e.calendar_id WHERE c.active=1 AND e.transp='OPAQUE' AND e.end_ts > ? AND e.start_ts < ?");
  /** Indisponibilités saisies + occupation externe (cache local : une erreur de synchro ne bloque jamais). */
  function excFor(lo, hi) {
    const exc = qExc.all(lo, hi);
    if (!settings.get("busy_enabled")) return exc;
    try { return exc.concat(qExt.all(lo, hi)); } catch { return exc; }
  }
  const qBook = db.prepare("SELECT b.id,b.service_id,b.resource_id,b.seats,b.start_ts,b.end_ts,b.block_start,b.block_end,(SELECT group_concat(resource_id) FROM booking_resources WHERE booking_id=b.id) rids FROM bookings b WHERE (b.status='confirmed' OR (b.status='pending_payment' AND (b.payment_expires_at IS NULL OR b.payment_expires_at > ?))) AND b.block_end > ? AND b.block_start < ?");
  // places retenues pour un inscrit de la liste d'attente (mode « premier inscrit ») : elles ne sont plus libres pour les autres
  const qHold = db.prepare("SELECT id,service_id,seats,slot_start,slot_end,block_start,block_end,hold_resources FROM waitlist WHERE status='offered' AND expires_at IS NOT NULL AND expires_at > ? AND slot_start IS NOT NULL AND block_end > ? AND block_start < ?");

  /** Ressources utilisables pour un service. Si toutes sont exigées, une ressource liée inactive rend le service indisponible. */
  const resourcesFor = (service) => {
    const list = qRes.all(service.id, service.id);
    if (service.require_all_resources) {
      const linked = qLinked.get(service.id).c;
      if (linked > 0 && list.length < linked) return [];
    }
    return list;
  };

  /** Réservations confirmées + places retenues qui touchent [lo, hi[. Chaque entrée a `rids` (toutes les ressources bloquées) et `seats`. */
  function loadBooks(lo, hi, opts, now) {
    const books = qBook.all(Date.now(), lo, hi).filter((b) => opts.ignoreBooking !== b.id).map((b) => ({ ...b, seats: b.seats || 1, rids: b.rids ? String(b.rids).split(",").map(Number) : b.resource_id != null ? [b.resource_id] : [] }));
    for (const h of qHold.all(now, lo, hi)) {
      if (opts.ignoreHold === h.id) continue;
      books.push({ id: -h.id, service_id: h.service_id, start_ts: h.slot_start, end_ts: h.slot_end, block_start: h.block_start, block_end: h.block_end, seats: h.seats || 1, rids: JSON.parse(h.hold_resources || "[]"), hold: true });
    }
    return books;
  }

  /** Créneaux pour un service sur `days` jours à partir de `from` : { free, full }. `full` = créneaux existants mais pris (hors fermetures/indisponibilités). */
  function compute(service, from, days, opts) {
    const tz = settings.get("tz");
    const now = opts.now ?? Date.now();
    const f = U.parseDate(from);
    if (!f) throw new U.HttpError(400, "err.date_invalid");
    days = Math.min(Math.max(parseInt(days) || 14, 1), 62);
    const seats = Math.max(1, Math.floor(+opts.seats) || 1);
    let resources = resourcesFor(service);
    // choix explicite du client : seul cet agenda est considéré (jamais d'attribution à un autre)
    if (opts.onlyResource) resources = resources.filter((r) => r.id === opts.onlyResource);
    if (!resources.length) return { free: [], full: [] };
    const all = !!service.require_all_resources;
    const dur = service.duration_min * MIN;
    const step = Math.max(service.slot_step || service.step_min || service.duration_min, 5) * MIN; // slot_step (n14) prime sur l'ancien step_min
    const earliest = opts.ignoreNotice ? 0 : now + P.noticeMin(service) * MIN;
    const latest = opts.ignoreNotice ? Infinity : now + service.max_days_ahead * 864e5;
    const rangeStart = U.zonedToUtc(f.y, f.m, f.d, 0, 0, tz);
    const l = U.addDays(f, days);
    const rangeEnd = U.zonedToUtc(l.y, l.m, l.d, 0, 0, tz);
    const lo = rangeStart - 864e5, hi = rangeEnd + 864e5;
    const exc = excFor(lo, hi);
    const books = loadBooks(lo, hi, opts, now);
    const closed = closures.closedSet(f, days);
    // par ressource : début candidat -> état d'occupation
    const perRes = resources.map((r) => {
      const cand = new Map();
      const rules = qAvail.all(r.id);
      for (let i = 0; i < days; i++) {
        const day = U.addDays(f, i);
        if (closed.has(U.dateStr(day))) continue; // fermeture / férié : aucun créneau proposé
        const wd = U.weekdayOf(day);
        for (const rule of rules.filter((x) => x.weekday === wd)) {
          // heures murales converties jour par jour : absorbe les changements d'heure
          const winS = U.zonedToUtc(day.y, day.m, day.d, Math.floor(rule.start_min / 60), rule.start_min % 60, tz);
          const winE = U.zonedToUtc(day.y, day.m, day.d, Math.floor(rule.end_min / 60), rule.end_min % 60, tz);
          for (let s = winS; s + dur <= winE; s += step) {
            if (s < earliest || s > latest) continue;
            cand.set(s, usage(service, r.id, s, exc, books, seats));
          }
        }
      }
      return { r, cand };
    });
    const out = new Map(), full = new Set();
    if (!all) {
      for (const { r, cand } of perRes) for (const [s, state] of cand) {
        if (state.free) { if (!out.has(s)) out.set(s, { start: s, end: s + dur, resource_id: r.id, resource_ids: [r.id], spots: state.spotsLeft }); }
        else if (state.reason === "booked") full.add(s);
      }
    } else {
      // toutes les ressources requises : intersection des disponibilités, libres en même temps
      for (const s of perRes[0].cand.keys()) {
        const states = perRes.map((p) => p.cand.get(s));
        if (states.some((x) => !x)) continue; // une ressource n'est pas ouverte à cet instant
        if (states.every((x) => x.free)) out.set(s, { start: s, end: s + dur, resource_id: resources[0].id, resource_ids: resources.map((r) => r.id), spots: Math.min(...states.map((x) => x.spotsLeft)) });
        else if (states.some((x) => x.reason === "booked") && !states.some((x) => x.reason === "blocked")) full.add(s);
      }
    }
    return {
      free: [...out.values()].sort((a, b) => a.start - b.start),
      full: [...full].filter((s) => !out.has(s)).sort((a, b) => a - b).map((s) => ({ start: s, end: s + dur })),
    };
  }
  const getSlots = (service, from, days = 14, opts = {}) => compute(service, from, days, opts).free;
  const getAllSlots = (service, from, days = 14, opts = {}) => compute(service, from, days, opts);

  /** Occupation d'une ressource pour un créneau candidat (`seats` places demandées). */
  function usage(service, resourceId, s, exc, books, seats = 1) {
    const e = s + service.duration_min * MIN;
    const bs = s - service.buffer_before * MIN, be = e + service.buffer_after * MIN;
    for (const x of exc) if ((x.resource_id == null || x.resource_id === resourceId) && x.start_ts < e && x.end_ts > s) return { free: false, reason: "blocked" };
    let taken = 0;
    for (const b of books) {
      if (!b.rids.includes(resourceId)) continue;
      if (b.block_start < be && b.block_end > bs) {
        if (service.capacity > 1 && b.service_id === service.id && b.start_ts === s) { taken += b.seats || 1; continue; }
        return { free: false, reason: "booked" };
      }
    }
    const left = service.capacity - taken;
    return left >= seats ? { free: true, spotsLeft: left } : { free: false, reason: "booked", spotsLeft: Math.max(left, 0) };
  }

  /** Vérifie un créneau précis. force = hors horaires d'ouverture autorisé (saisie par le professionnel). */
  function check(service, start, opts = {}) {
    const tz = settings.get("tz");
    const resources = resourcesFor(service);
    if (!resources.length) return null;
    const seats = Math.max(1, Math.floor(+opts.seats) || 1);
    const now = opts.now ?? Date.now();
    const all = !!service.require_all_resources;
    const p = U.localParts(start, tz);
    if (!opts.force) {
      const slots = getSlots(service, U.dateStr(p), 1, opts);
      const hit = slots.find((x) => x.start === start);
      if (!hit) return null;
      if (opts.resourceId && !all) {
        // revalide pour la ressource demandée
        const exc = excFor(start - 864e5, start + 864e5), books = loadBooks(start - 864e5, start + 864e5, opts, now);
        const st = usage(service, opts.resourceId, start, exc, books, seats);
        return st.free ? { resource_id: opts.resourceId, resource_ids: [opts.resourceId], spots: st.spotsLeft } : null;
      }
      return hit;
    }
    const exc = excFor(start - 864e5, start + 864e5), books = loadBooks(start - 864e5, start + 864e5, opts, now);
    if (all) {
      const sts = resources.map((r) => usage(service, r.id, start, exc, books, seats));
      return sts.every((x) => x.free) ? { resource_id: resources[0].id, resource_ids: resources.map((r) => r.id), spots: Math.min(...sts.map((x) => x.spotsLeft)) } : null;
    }
    for (const r of resources) {
      if (opts.resourceId && r.id !== opts.resourceId) continue;
      const st = usage(service, r.id, start, exc, books, seats);
      if (st.free) return { resource_id: r.id, resource_ids: [r.id], spots: st.spotsLeft };
    }
    return null;
  }

  /** Agenda choisi par le client : option active, service sans ressources combinées, agenda actif et lié. Lève 400 sinon. */
  function provider(service, id) {
    if (!service.client_choice || service.require_all_resources) throw new U.HttpError(400, "err.provider_disabled");
    const n = typeof id === "number" ? id : /^\d{1,12}$/.test(String(id)) ? Number(id) : NaN;
    if (!Number.isInteger(n) || !resourcesFor(service).some((r) => r.id === n)) throw new U.HttpError(400, "err.provider_invalid");
    return n;
  }
  const hasChoice = (v) => v !== undefined && v !== null && v !== "";

  return { getSlots, getAllSlots, check, resourcesFor, closures, provider, hasChoice };
}
module.exports = { make };
