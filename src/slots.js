"use strict";
const U = require("./util");
const P = require("./policies");
const MIN = 60000;

function make(db, settings) {
  const closures = require("./closures").make(db, settings);
  const qRes = db.prepare("SELECT r.* FROM resources r WHERE r.active=1 AND (EXISTS(SELECT 1 FROM service_resources sr WHERE sr.service_id=? AND sr.resource_id=r.id) OR NOT EXISTS(SELECT 1 FROM service_resources WHERE service_id=?)) ORDER BY r.position, r.id");
  const qAvail = db.prepare("SELECT weekday,start_min,end_min FROM availability WHERE resource_id=?");
  const qExc = db.prepare("SELECT resource_id,start_ts,end_ts FROM exceptions WHERE end_ts > ? AND start_ts < ?");
  const qExt = db.prepare("SELECT c.resource_id, e.start_ts, e.end_ts FROM external_events e JOIN calendars_external c ON c.id=e.calendar_id WHERE c.active=1 AND e.transp='OPAQUE' AND e.end_ts > ? AND e.start_ts < ?");
  /** Indisponibilités saisies + occupation externe (cache local : une erreur de synchro ne bloque jamais). */
  function excFor(lo, hi) {
    const exc = qExc.all(lo, hi);
    if (!settings.get("busy_enabled")) return exc;
    try { return exc.concat(qExt.all(lo, hi)); } catch { return exc; }
  }
  const qBook = db.prepare("SELECT id,service_id,resource_id,start_ts,end_ts,block_start,block_end FROM bookings WHERE status='confirmed' AND block_end > ? AND block_start < ?");

  const resourcesFor = (service) => qRes.all(service.id, service.id);

  /** Créneaux libres pour un service, sur `days` jours à partir de `from` (AAAA-MM-JJ, fuseau de l'établissement). */
  function getSlots(service, from, days = 14, opts = {}) {
    const tz = settings.get("tz");
    const now = opts.now ?? Date.now();
    const f = U.parseDate(from);
    if (!f) throw new U.HttpError(400, "Date invalide (AAAA-MM-JJ).");
    days = Math.min(Math.max(parseInt(days) || 14, 1), 62);
    const resources = resourcesFor(service);
    if (!resources.length) return [];
    const dur = service.duration_min * MIN;
    const step = Math.max(service.step_min || service.duration_min, 5) * MIN;
    const earliest = opts.ignoreNotice ? 0 : now + P.noticeMin(service) * MIN;
    const latest = opts.ignoreNotice ? Infinity : now + service.max_days_ahead * 864e5;
    const rangeStart = U.zonedToUtc(f.y, f.m, f.d, 0, 0, tz);
    const l = U.addDays(f, days);
    const rangeEnd = U.zonedToUtc(l.y, l.m, l.d, 0, 0, tz);
    const lo = rangeStart - 864e5, hi = rangeEnd + 864e5;
    const exc = excFor(lo, hi);
    const books = qBook.all(lo, hi).filter((b) => opts.ignoreBooking !== b.id);
    const closed = closures.closedSet(f, days);
    const out = new Map();
    for (const r of resources) {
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
            const state = usage(service, r.id, s, exc, books);
            if (!state.free) continue;
            if (!out.has(s)) out.set(s, { start: s, end: s + dur, resource_id: r.id, spots: state.spotsLeft });
          }
        }
      }
    }
    return [...out.values()].sort((a, b) => a.start - b.start);
  }

  /** Occupation d'une ressource pour un créneau candidat. */
  function usage(service, resourceId, s, exc, books) {
    const e = s + service.duration_min * MIN;
    const bs = s - service.buffer_before * MIN, be = e + service.buffer_after * MIN;
    for (const x of exc) if ((x.resource_id == null || x.resource_id === resourceId) && x.start_ts < e && x.end_ts > s) return { free: false };
    let seats = 0;
    for (const b of books) {
      if (b.resource_id !== resourceId) continue;
      if (b.block_start < be && b.block_end > bs) {
        if (service.capacity > 1 && b.service_id === service.id && b.start_ts === s) { seats++; continue; }
        return { free: false };
      }
    }
    return seats < service.capacity ? { free: true, spotsLeft: service.capacity - seats } : { free: false };
  }

  /** Vérifie un créneau précis. force = hors horaires d'ouverture autorisé (saisie par le professionnel). */
  function check(service, start, opts = {}) {
    const tz = settings.get("tz");
    const resources = resourcesFor(service);
    if (!resources.length) return null;
    const p = U.localParts(start, tz);
    if (!opts.force) {
      const slots = getSlots(service, U.dateStr(p), 1, opts);
      const hit = slots.find((x) => x.start === start);
      if (!hit) return null;
      if (opts.resourceId) {
        // revalide pour la ressource demandée
        const exc = excFor(start - 864e5, start + 864e5), books = qBook.all(start - 864e5, start + 864e5).filter((b) => opts.ignoreBooking !== b.id);
        const st = usage(service, opts.resourceId, start, exc, books);
        return st.free ? { resource_id: opts.resourceId, spots: st.spotsLeft } : null;
      }
      return hit;
    }
    const exc = excFor(start - 864e5, start + 864e5), books = qBook.all(start - 864e5, start + 864e5).filter((b) => opts.ignoreBooking !== b.id);
    for (const r of resources) {
      if (opts.resourceId && r.id !== opts.resourceId) continue;
      const st = usage(service, r.id, start, exc, books);
      if (st.free) return { resource_id: r.id, spots: st.spotsLeft };
    }
    return null;
  }

  return { getSlots, check, resourcesFor, closures };
}
module.exports = { make };
