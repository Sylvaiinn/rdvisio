"use strict";
// Fermetures : jours fériés d'un pays (règles) + fermetures annuelles récurrentes (jour/mois → jour/mois).
// Une journée fermée n'offre aucun créneau, pour tous les agendas. Les rendez-vous existants ne sont jamais touchés.
const U = require("./util");
const H = require("./holidays");

const DAYS_IN_MONTH = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // février : 29 accepté (année bissextile)
const md = (m, d) => m * 100 + d;
/** Le jour (m, d) est-il dans la période récurrente ? Gère le chevauchement d'année (24 déc → 2 janv.). */
function inPeriod(c, m, d) {
  const s = md(c.start_month, c.start_day), e = md(c.end_month, c.end_day), x = md(m, d);
  return s <= e ? x >= s && x <= e : x >= s || x <= e;
}

function make(db, settings) {
  const holidayCache = new Map();
  const yearHolidays = (country, year) => {
    const k = country + year;
    if (!holidayCache.has(k)) holidayCache.set(k, H.holidaysOnYear(country, year));
    return holidayCache.get(k);
  };
  const listAnnual = () => db.prepare("SELECT * FROM annual_closures ORDER BY start_month, start_day, id").all().map((r) => ({ ...r, active: !!r.active }));

  /** Instantané de la configuration (lu une fois), à passer à closedInfo. */
  function snapshot() {
    return { country: settings.get("holiday_country"), reopened: new Set(settings.get("holiday_reopened")), annual: listAnnual().filter((c) => c.active) };
  }
  /** { type, label } si la journée est fermée, sinon null. day = {y, m, d}. */
  function closedInfo(day, snap = snapshot()) {
    const date = U.dateStr(day);
    for (const c of snap.annual) if (inPeriod(c, day.m, day.d)) return { type: "annual", label: c.label };
    if (snap.country) {
      const h = yearHolidays(snap.country, day.y).find((x) => x.date === date && !snap.reopened.has(x.id));
      if (h) return { type: "holiday", label: h.name };
    }
    return null;
  }
  /** Jours fermés sur [from, from+days[ : Map AAAA-MM-JJ → { type, label }. */
  function closedSet(from, days, snap = snapshot()) {
    const out = new Map();
    for (let i = 0; i < days; i++) { const day = U.addDays(from, i); const c = closedInfo(day, snap); if (c) out.set(U.dateStr(day), c); }
    return out;
  }
  /** Jours fermés à venir (jusqu'à `days` jours) avec leurs bornes en ms, pour la recherche de conflits. */
  function upcomingClosedDays(snap, days = 730, now = Date.now()) {
    const tz = settings.get("tz");
    const p = U.localParts(now, tz), from = { y: p.y, m: p.m, d: p.d };
    const out = new Map();
    for (let i = 0; i < days; i++) {
      const day = U.addDays(from, i), c = closedInfo(day, snap);
      if (!c) continue;
      const n = U.addDays(day, 1);
      out.set(U.dateStr(day), { date: U.dateStr(day), label: c.label, type: c.type, start: U.zonedToUtc(day.y, day.m, day.d, 0, 0, tz), end: U.zonedToUtc(n.y, n.m, n.d, 0, 0, tz) });
    }
    return out;
  }
  /** Rendez-vous confirmés à venir qui chevauchent les jours fermés donnés (Map issue de upcomingClosedDays). */
  function conflictsIn(days, now = Date.now()) {
    const list = [...days.values()].sort((a, b) => a.start - b.start);
    if (!list.length) return [];
    const rows = db.prepare("SELECT b.id,b.ref,b.name,b.email,b.start_ts,b.end_ts,b.resource_id,s.name service FROM bookings b JOIN services s ON s.id=b.service_id WHERE b.status IN ('confirmed','pending_payment') AND b.end_ts > ? AND b.start_ts < ? ORDER BY b.start_ts")
      .all(Math.max(now, list[0].start), list[list.length - 1].end);
    const out = [];
    for (const b of rows) {
      const hit = list.find((d) => b.start_ts < d.end && b.end_ts > d.start);
      if (hit) out.push({ id: b.id, ref: b.ref, name: b.name, email: b.email, service: b.service, start: b.start_ts, end: b.end_ts, resource_id: b.resource_id, closure: hit.label, closure_date: hit.date });
    }
    return out;
  }
  /** Rendez-vous touchés par les jours qui deviennent fermés entre deux états de configuration. */
  function newConflicts(before, after, now = Date.now()) {
    const b = upcomingClosedDays(before, 730, now), a = upcomingClosedDays(after, 730, now);
    for (const k of b.keys()) a.delete(k);
    return conflictsIn(a, now);
  }
  /** Rendez-vous en conflit avec une période ponctuelle [s, e[ (indisponibilité), éventuellement limitée à un agenda. */
  function conflictsForRange(s, e, resourceId = null) {
    return db.prepare("SELECT b.id,b.ref,b.name,b.email,b.start_ts start,b.end_ts end,b.resource_id,s.name service FROM bookings b JOIN services s ON s.id=b.service_id WHERE b.status IN ('confirmed','pending_payment') AND b.start_ts < ? AND b.end_ts > ? AND (? IS NULL OR b.resource_id=? OR EXISTS(SELECT 1 FROM booking_resources br WHERE br.booking_id=b.id AND br.resource_id=?)) ORDER BY b.start_ts")
      .all(e, s, resourceId, resourceId, resourceId);
  }

  function validAnnual(b) {
    const label = U.clean(b.label, 80);
    if (label.length < 2) throw new U.HttpError(400, "Libellé requis (2 caractères au moins).");
    const num = (v, lo, hi, what) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new U.HttpError(400, `${what} invalide.`); return n; };
    const sm = num(b.start_month, 1, 12, "Mois de début"), em = num(b.end_month, 1, 12, "Mois de fin");
    const sd = num(b.start_day, 1, DAYS_IN_MONTH[sm], "Jour de début"), ed = num(b.end_day, 1, DAYS_IN_MONTH[em], "Jour de fin");
    return { label, start_month: sm, start_day: sd, end_month: em, end_day: ed };
  }

  return { snapshot, closedInfo, closedSet, upcomingClosedDays, conflictsIn, newConflicts, conflictsForRange, listAnnual, validAnnual, yearHolidays };
}
module.exports = { make, inPeriod };
