"use strict";
// Occupation externe en lecture : import de calendriers ICS (URL publiques ou privées avec jeton), sans OAuth.
// - parseICS : analyseur iCalendar interne (dépliage, TZID via Intl, journée entière, DURATION, RRULE courantes, EXDATE, RECURRENCE-ID).
// - fetchICS : récupération durcie (SSRF, HTTPS, redirections manuelles revalidées, 10 s, 5 Mo, aucun corps d'erreur renvoyé).
// - make(app) : stockage (URL chiffrée), cache d'événements, synchronisation périodique.
// CalDAV n'est pas géré : seules les URL ICS (webcal:// accepté) le sont.
const dns = require("node:dns").promises;
const net = require("node:net");
const U = require("./util");
const { privateIp } = require("./hooks");
const { tx, num } = require("./db");

const MAX_BYTES = 5 * 1024 * 1024, MAX_EVENTS = 5000, MAX_RAW = 20000, MAX_CALENDARS = 20;
const PAST_DAYS = 1, FUTURE_DAYS = 120, TIMEOUT_MS = 10000, MAX_REDIRECTS = 3;

class BusyError extends Error {} // message sûr, affichable à l'administrateur

/* ====================== analyseur iCalendar ====================== */

const WIN_TZ = { "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris", "Central Europe Standard Time": "Europe/Budapest", "Central European Standard Time": "Europe/Warsaw", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik", "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev", "GTB Standard Time": "Europe/Bucharest", "Russian Standard Time": "Europe/Moscow", "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago", "Mountain Standard Time": "America/Denver", "Pacific Standard Time": "America/Los_Angeles", "UTC": "UTC", "Tokyo Standard Time": "Asia/Tokyo", "China Standard Time": "Asia/Shanghai", "India Standard Time": "Asia/Kolkata", "AUS Eastern Standard Time": "Australia/Sydney" };
const DAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const dayNum = (p) => Math.floor(Date.UTC(p.y, p.m - 1, p.d) / 864e5);
const fromDayNum = (n) => { const t = new Date(n * 864e5); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const wdOf = (p) => new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();

function unfold(text) { return text.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n"); }
function splitQ(s, sep) { // coupe sur sep hors guillemets
  const out = []; let cur = "", q = false;
  for (const ch of s) { if (ch === '"') q = !q; if (ch === sep && !q) { out.push(cur); cur = ""; } else cur += ch; }
  out.push(cur); return out;
}
function parseLine(line) {
  let q = false, colon = -1;
  for (let i = 0; i < line.length; i++) { const ch = line[i]; if (ch === '"') q = !q; else if (ch === ":" && !q) { colon = i; break; } }
  if (colon < 1) return null;
  const [name, ...ps] = splitQ(line.slice(0, colon), ";");
  const params = {};
  for (const p of ps) { const k = p.indexOf("="); if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, ""); }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}
function resolveTz(name, def) {
  if (!name) return def;
  if (U.validTz(name)) return name;
  if (WIN_TZ[name]) return WIN_TZ[name];
  const tail = name.split("/").slice(-2).join("/"); // « /mozilla.org/20050126_1/Europe/Paris »
  if (U.validTz(tail)) return tail;
  return def; // fuseau inconnu : heure flottante, lue dans le fuseau de l'établissement
}
/** Valeur de date ou date-heure iCalendar → { allDay, y,m,d,h,mi,s, tz } ou null. */
function parseTime(value, params, defTz) {
  value = String(value).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (m && (params.VALUE || "DATE").toUpperCase() !== "DATE-TIME") { const t = { allDay: true, y: +m[1], m: +m[2], d: +m[3], h: 0, mi: 0, s: 0, tz: defTz }; return validDate(t) ? t : null; }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(value);
  if (!m) return null;
  const t = { allDay: false, y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0), tz: m[7] ? "UTC" : resolveTz(params.TZID, defTz) };
  if (t.h > 23 || t.mi > 59 || t.s > 60) return null;
  return validDate(t) ? t : null;
}
function validDate(t) { const x = new Date(Date.UTC(t.y, t.m - 1, t.d)); return t.m >= 1 && t.m <= 12 && x.getUTCFullYear() === t.y && x.getUTCMonth() === t.m - 1 && x.getUTCDate() === t.d; }
const toMs = (t) => (t.tz === "UTC" ? Date.UTC(t.y, t.m - 1, t.d, t.h, t.mi, t.s) : U.zonedToUtc(t.y, t.m, t.d, t.h, t.mi, t.tz) + t.s * 1000);
function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(String(v).trim());
  if (!m) return null;
  const ms = ((+m[2] || 0) * 7 + (+m[3] || 0)) * 864e5 + (+m[4] || 0) * 36e5 + (+m[5] || 0) * 6e4 + (+m[6] || 0) * 1000;
  return m[1] === "-" ? -ms : ms;
}
function parseRrule(v) {
  const r = {};
  for (const part of String(v).split(";")) { const k = part.indexOf("="); if (k > 0) r[part.slice(0, k).toUpperCase()] = part.slice(k + 1); }
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes((r.FREQ || "").toUpperCase())) return null; // HOURLY, etc. : occurrence de base seule
  const list = (s, f) => (s ? s.split(",").map(f).filter((x) => x != null) : null);
  return {
    freq: r.FREQ.toUpperCase(), interval: Math.max(1, Math.min(parseInt(r.INTERVAL) || 1, 1000)), count: r.COUNT ? Math.max(0, parseInt(r.COUNT) || 0) : null, until: r.UNTIL || null,
    byday: list(r.BYDAY, (x) => { const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(x.trim()); return m ? { ord: m[1] ? parseInt(m[1]) : 0, wd: DAYS[m[2].toUpperCase()] } : null; }),
    bymonthday: list(r.BYMONTHDAY, (x) => { const n = parseInt(x); return n && Math.abs(n) <= 31 ? n : null; }),
    bymonth: list(r.BYMONTH, (x) => { const n = parseInt(x); return n >= 1 && n <= 12 ? n : null; }),
    bysetpos: list(r.BYSETPOS, (x) => parseInt(x) || null),
    wkst: DAYS[(r.WKST || "MO").toUpperCase()] ?? 1,
  };
}
/** Jours d'un mois répondant aux contraintes (BYMONTHDAY / BYDAY avec rang / BYSETPOS), sinon `defDay`. */
function monthDays(y, m, rule, defDay) {
  const n = dim(y, m); let days;
  const nth = (wd, ord) => {
    const all = []; for (let d = 1; d <= n; d++) if (wdOf({ y, m, d }) === wd) all.push(d);
    if (!ord) return all;
    const x = ord > 0 ? all[ord - 1] : all[all.length + ord]; return x ? [x] : [];
  };
  if (rule.bymonthday) {
    days = rule.bymonthday.map((x) => (x > 0 ? x : n + x + 1)).filter((x) => x >= 1 && x <= n);
    if (rule.byday) { const w = new Set(rule.byday.map((b) => b.wd)); days = days.filter((d) => w.has(wdOf({ y, m, d }))); }
  } else if (rule.byday) {
    days = rule.byday.flatMap((b) => nth(b.wd, b.ord));
  } else days = defDay <= n ? [defDay] : [];
  days = [...new Set(days)].sort((a, b) => a - b);
  if (rule.bysetpos) days = [...new Set(rule.bysetpos.map((p) => (p > 0 ? days[p - 1] : days[days.length + p])).filter(Boolean))].sort((a, b) => a - b);
  return days;
}
/** Dates civiles (locales) des occurrences, par ordre croissant, à partir de `start` (infini : l'appelant s'arrête). */
function* occurrenceDates(rule, start) {
  const s0 = dayNum(start);
  if (rule.freq === "DAILY") {
    for (let k = 0; ; k++) {
      const p = fromDayNum(s0 + k * rule.interval);
      if (rule.byday && !rule.byday.some((b) => b.wd === wdOf(p))) continue;
      if (rule.bymonth && !rule.bymonth.includes(p.m)) continue;
      if (rule.bymonthday && !rule.bymonthday.some((x) => (x > 0 ? x : dim(p.y, p.m) + x + 1) === p.d)) continue;
      yield p;
    }
  } else if (rule.freq === "WEEKLY") {
    const base = s0 - ((wdOf(start) - rule.wkst + 7) % 7);
    const wds = (rule.byday ? [...new Set(rule.byday.map((b) => b.wd))] : [wdOf(start)]).sort((a, b) => ((a - rule.wkst + 7) % 7) - ((b - rule.wkst + 7) % 7));
    for (let k = 0; ; k++) for (const wd of wds) {
      const n = base + k * 7 * rule.interval + ((wd - rule.wkst + 7) % 7);
      if (n < s0) continue;
      const p = fromDayNum(n);
      if (rule.bymonth && !rule.bymonth.includes(p.m)) continue;
      yield p;
    }
  } else if (rule.freq === "MONTHLY") {
    for (let k = 0; ; k++) {
      const idx = start.y * 12 + start.m - 1 + k * rule.interval, y = Math.floor(idx / 12), m = (idx % 12) + 1;
      if (rule.bymonth && !rule.bymonth.includes(m)) continue;
      for (const d of monthDays(y, m, rule, start.d)) { if (dayNum({ y, m, d }) >= s0) yield { y, m, d }; }
    }
  } else {
    for (let k = 0; ; k++) {
      const y = start.y + k * rule.interval;
      for (const m of [...(rule.bymonth || [start.m])].sort((a, b) => a - b)) for (const d of monthDays(y, m, rule, start.d)) { if (dayNum({ y, m, d }) >= s0) yield { y, m, d }; }
    }
  }
}

/**
 * Analyse un flux iCalendar. Renvoie { events: [{uid,start,end,transp}], truncated, skipped }.
 * Fenêtre : [now - pastDays, now + futureDays]. Les STATUS:CANCELLED sont ignorés ; TRANSP est conservé (OPAQUE/TRANSPARENT).
 */
function parseICS(text, opts = {}) {
  const now = opts.now ?? Date.now(), defTz = opts.tz && U.validTz(opts.tz) ? opts.tz : "UTC";
  const winS = now - (opts.pastDays ?? PAST_DAYS) * 864e5, winE = now + (opts.futureDays ?? FUTURE_DAYS) * 864e5;
  const maxEvents = opts.maxEvents ?? MAX_EVENTS;
  const lines = unfold(String(text).replace(/^\uFEFF/, ""));
  const vevents = []; let cur = null, depth = 0;
  for (const raw of lines) {
    if (!raw) continue;
    const p = parseLine(raw); if (!p) continue;
    if (p.name === "BEGIN") { if (p.value.toUpperCase() === "VEVENT" && depth === 0) { if (vevents.length >= MAX_RAW) break; cur = { props: [] }; vevents.push(cur); } else if (cur) depth++; continue; }
    if (p.name === "END") { if (p.value.toUpperCase() === "VEVENT" && depth === 0) cur = null; else if (cur && depth > 0) depth--; continue; } // VALARM imbriqués ignorés
    if (cur && depth === 0) cur.props.push(p);
  }
  const overrides = new Map(); // uid -> Set(ms des occurrences remplacées)
  const parsed = [];
  for (const v of vevents) {
    const get = (n) => v.props.find((p) => p.name === n);
    const status = (get("STATUS") || { value: "" }).value.trim().toUpperCase();
    const dts = get("DTSTART"); if (!dts) continue;
    const start = parseTime(dts.value, dts.params, defTz); if (!start) continue;
    const ev = { uid: ((get("UID") || {}).value || "").trim().slice(0, 255) || "ev-" + parsed.length, status, transp: ((get("TRANSP") || {}).value || "OPAQUE").trim().toUpperCase() === "TRANSPARENT" ? "TRANSPARENT" : "OPAQUE", start };
    const dte = get("DTEND") || get("DUE"), dur = get("DURATION");
    const end = dte ? parseTime(dte.value, dte.params, defTz) : null;
    if (start.allDay) {
      let n = 1;
      if (end) n = Math.max(1, end.allDay ? dayNum(end) - dayNum(start) : Math.ceil((toMs(end) - toMs(start)) / 864e5));
      else if (dur) { const d = parseDuration(dur.value); if (d != null) n = Math.max(1, Math.ceil(d / 864e5)); }
      ev.days = n;
    } else if (end) ev.durMs = Math.max(0, toMs(end) - toMs(start));
    else if (dur) ev.durMs = Math.max(0, parseDuration(dur.value) || 0);
    else ev.durMs = 0;
    const rid = get("RECURRENCE-ID");
    if (rid) { const t = parseTime(rid.value, rid.params, defTz); if (t) { ev.recId = toMs(t); if (!overrides.has(ev.uid)) overrides.set(ev.uid, new Set()); overrides.get(ev.uid).add(ev.recId); } }
    const rr = get("RRULE"); if (rr && !rid) ev.rule = parseRrule(rr.value);
    ev.ex = new Set();
    for (const x of v.props.filter((p) => p.name === "EXDATE")) for (const val of x.value.split(",")) { const t = parseTime(val, x.params, defTz); if (t) ev.ex.add(toMs(t)); }
    parsed.push(ev);
  }
  const out = []; let truncated = false, skipped = 0;
  const HARD = maxEvents * 4;
  const push = (uid, s, e, transp) => { if (e > winS && s < winE) { if (out.length >= HARD) { truncated = true; return false; } out.push({ uid, start: s, end: Math.max(e, s), transp }); } return true; };
  const span = (ev, y, m, d) => {
    if (ev.start.allDay) return [U.zonedToUtc(y, m, d, 0, 0, defTz), U.zonedToUtc(...Object.values(fromDayNum(dayNum({ y, m, d }) + ev.days)), 0, 0, defTz)];
    const s = toMs({ ...ev.start, y, m, d }); return [s, s + ev.durMs];
  };
  const limitNum = dayNum(U.localParts(winE, "UTC")) + 2;
  for (const ev of parsed) {
    if (ev.status === "CANCELLED") { skipped++; continue; }
    if (!ev.rule) { // événement simple (ou exception de série)
      const [s, e] = span(ev, ev.start.y, ev.start.m, ev.start.d);
      if (!push(ev.uid, s, e, ev.transp)) break; continue;
    }
    let until = null;
    if (ev.rule.until) { const t = parseTime(ev.rule.until, {}, defTz); if (t) until = t.allDay ? U.zonedToUtc(...Object.values(fromDayNum(dayNum(t) + 1)), 0, 0, ev.start.tz) - 1 : toMs(t); }
    const ovr = overrides.get(ev.uid);
    let n = 0, guard = 0;
    for (const p of occurrenceDates(ev.rule, ev.start)) {
      if (++guard > 120000 || dayNum(p) > limitNum) break;
      const [s, e] = span(ev, p.y, p.m, p.d);
      if (until != null && s > until) break;
      if (ev.rule.count != null && ++n > ev.rule.count) break;
      if (ev.ex.has(s) || (ovr && ovr.has(s))) continue;
      if (!push(ev.uid, s, e, ev.transp)) break;
    }
    if (truncated) break;
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end);
  if (out.length > maxEvents) { truncated = true; out.length = maxEvents; }
  return { events: out, truncated, skipped };
}

/* ====================== récupération (SSRF) ====================== */

const ALWAYS_BLOCKED_HOSTS = new Set(["metadata.google.internal", "metadata", "instance-data", "instance-data.ec2.internal"]);
const ALWAYS_BLOCKED_IPS = new Set(["169.254.169.254", "169.254.170.2", "100.100.100.200", "192.0.0.192", "168.63.129.16", "fd00:ec2::254"]);
/** Normalise les adresses IPv4 mappées en IPv6 (::ffff:a.b.c.d ou ::ffff:xxxx:xxxx). */
function normIp(ip) {
  let x = String(ip).toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  let m = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x) || /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
  if (m) return m[1];
  m = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
  if (m) { const a = parseInt(m[1], 16), b = parseInt(m[2], 16); return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`; }
  return x;
}
const alwaysBlocked = (ip) => ALWAYS_BLOCKED_IPS.has(ip) || /^169\.254\./.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip); // métadonnées cloud et lien-local : jamais
function normalizeUrl(str) {
  str = String(str || "").trim();
  if (!str || str.length > 2000 || /[\s"'<>]/.test(str)) throw new BusyError("URL invalide.");
  str = str.replace(/^webcals?:\/\//i, (m) => (/s:/i.test(m) ? "https://" : "https://"));
  let u; try { u = new URL(str); } catch { throw new BusyError("URL invalide."); }
  if (!["https:", "http:"].includes(u.protocol)) throw new BusyError("Schéma refusé (https ou webcal attendu).");
  return u;
}
/** Valide une cible avant chaque connexion (et après chaque redirection). */
async function checkTarget(u, allowPrivate) {
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || ALWAYS_BLOCKED_HOSTS.has(host)) throw new BusyError("Adresse refusée.");
  if (!allowPrivate && u.protocol !== "https:") throw new BusyError("HTTPS requis.");
  let addrs;
  if (net.isIP(host)) addrs = [host];
  else { try { addrs = (await dns.lookup(host, { all: true })).map((a) => a.address); } catch { throw new BusyError("Adresse introuvable."); } }
  if (!addrs.length) throw new BusyError("Adresse introuvable.");
  for (const a of addrs.map(normIp)) {
    if (alwaysBlocked(a)) throw new BusyError("Adresse refusée.");
    if (!allowPrivate && privateIp(a)) throw new BusyError("Adresse privée refusée.");
  }
}
async function readLimited(res, max) {
  const cl = +res.headers.get("content-length"); if (cl > max) { try { res.body && res.body.cancel(); } catch {} throw new BusyError("Fichier trop volumineux (5 Mo max)."); }
  if (!res.body) return "";
  const chunks = []; let total = 0;
  for await (const ch of res.body) { total += ch.length; if (total > max) { try { await res.body.cancel(); } catch {} throw new BusyError("Fichier trop volumineux (5 Mo max)."); } chunks.push(ch); }
  return Buffer.concat(chunks).toString("utf8");
}
/** Télécharge un ICS. Ne renvoie jamais de corps d'erreur distant : uniquement des messages fixes. */
async function fetchICS(urlStr, { allowPrivate = false } = {}) {
  let u = normalizeUrl(urlStr);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let auth = u.username || u.password ? "Basic " + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64") : null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      u.username = ""; u.password = "";
      await checkTarget(u, allowPrivate);
      const headers = { "user-agent": "rdv-busy/1", accept: "text/calendar, text/plain;q=0.5, */*;q=0.1" };
      if (auth) headers.authorization = auth;
      const res = await fetch(u.href, { redirect: "manual", signal, headers });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location"); try { res.body && res.body.cancel(); } catch {}
        if (!loc) throw new BusyError("Redirection invalide.");
        let next; try { next = new URL(loc, u); } catch { throw new BusyError("Redirection invalide."); }
        if (!["https:", "http:"].includes(next.protocol)) throw new BusyError("Redirection refusée.");
        if (next.origin !== u.origin) auth = null; // les identifiants ne suivent jamais vers une autre origine
        u = next; continue;
      }
      if (!res.ok) { try { res.body && res.body.cancel(); } catch {} throw new BusyError(`Réponse HTTP ${res.status}.`); }
      const text = await readLimited(res, MAX_BYTES);
      if (!/^\s*BEGIN:VCALENDAR/i.test(text.replace(/^\uFEFF/, ""))) throw new BusyError("Format invalide (ICS attendu).");
      return text;
    }
    throw new BusyError("Trop de redirections.");
  } catch (e) {
    if (e instanceof BusyError) throw e;
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) throw new BusyError("Délai dépassé (10 s).");
    throw new BusyError("Échec de la connexion.");
  }
}

/* ====================== service ====================== */

function make(app) {
  const { db, cfg, settings, audit } = app;
  const freqMs = () => settings.get("busy_refresh_min") * 60000;
  const allowPrivate = () => !!settings.get("busy_allow_private");
  const nextAt = new Map(), inflight = new Set();
  let running = false;
  const urlOf = (row) => { const u = U.tryDecrypt(cfg.secret, row.url_enc); if (u === null) throw new BusyError("Adresse illisible, ressaisissez-la."); return u; };
  const mask = (url) => { try { const u = new URL(url.replace(/^webcals?:/i, "https:")); return `${u.protocol}//${u.host}/••••`; } catch { return "••••"; } };
  const staleOf = (row) => settings.get("busy_enabled") && !!row.active && Date.now() - (row.last_sync || row.created_at) > 3 * freqMs();

  function view(row) {
    let url_masked = "••••", url_unreadable = false; try { url_masked = mask(urlOf(row)); } catch { url_unreadable = true; }
    return { url_unreadable, id: row.id, label: row.label, resource_id: row.resource_id, active: !!row.active, url_masked, has_url: true, created_at: row.created_at, last_sync: row.last_sync, last_attempt: row.last_attempt, last_status: row.last_status, last_error: row.last_error, last_count: row.last_count, stale: staleOf(row) };
  }
  const get = (id) => db.prepare("SELECT * FROM calendars_external WHERE id=?").get(id);
  const list = () => db.prepare("SELECT * FROM calendars_external ORDER BY id").all().map(view);
  const parseOpts = () => ({ tz: settings.get("tz") });

  async function syncOne(id, ctx) {
    const row = get(id); if (!row) throw new U.HttpError(404, "Calendrier introuvable.");
    if (inflight.has(id)) return view(row);
    inflight.add(id);
    const prev = row.last_status, now = Date.now();
    let status = "ok", error = null, count = 0;
    try {
      const text = await fetchICS(urlOf(row), { allowPrivate: allowPrivate() });
      const r = parseICS(text, parseOpts());
      tx(db, () => {
        db.prepare("DELETE FROM external_events WHERE calendar_id=?").run(id);
        const ins = db.prepare("INSERT INTO external_events(calendar_id,uid,start_ts,end_ts,transp) VALUES(?,?,?,?,?)");
        for (const e of r.events) ins.run(id, e.uid, e.start, e.end, e.transp);
      });
      count = r.events.filter((e) => e.transp === "OPAQUE").length;
      if (r.truncated) { status = "partial"; error = "Calendrier tronqué (5000 événements maximum)."; }
      db.prepare("UPDATE calendars_external SET last_sync=?, last_attempt=?, last_status=?, last_error=?, last_count=? WHERE id=?").run(now, now, status, error, count, id);
    } catch (e) {
      status = "error"; error = e instanceof BusyError ? e.message : "Échec de la synchronisation."; // le cache précédent est conservé
      db.prepare("UPDATE calendars_external SET last_attempt=?, last_status='error', last_error=? WHERE id=?").run(now, error, id);
    } finally { inflight.delete(id); }
    const f = freqMs(), jit = Math.random() * Math.min(120000, f * 0.1);
    nextAt.set(id, now + (status === "error" ? Math.min(f, 900000) : f) + jit);
    if (ctx) audit.log(ctx, "busy.synced", { type: "calendar_external", id }, { label: row.label, status, events: count });
    else if (status === "error" && prev !== "error") audit.log(null, "busy.sync_failed", { type: "calendar_external", id }, { label: row.label, error });
    else if (status !== "error" && prev === "error") audit.log(null, "busy.sync_recovered", { type: "calendar_external", id }, { label: row.label });
    return view(get(id));
  }

  /** Tâche périodique : séquentielle, sans chevauchement, avec gigue. Ne lève jamais. */
  async function tick() {
    if (running || !settings.get("busy_enabled")) return 0;
    running = true; let n = 0;
    try {
      const f = freqMs(), now = Date.now();
      for (const row of db.prepare("SELECT * FROM calendars_external WHERE active=1 ORDER BY id").all()) {
        let t = nextAt.get(row.id);
        if (t === undefined) { t = row.last_attempt == null ? now + Math.random() * 30000 : row.last_attempt + f + Math.random() * Math.min(120000, f * 0.1); nextAt.set(row.id, t); }
        if (Date.now() < Math.min(t, (row.last_attempt || 0) + f + 120000)) continue;
        try { await syncOne(row.id); n++; } catch {}
      }
    } finally { running = false; }
    return n;
  }

  function resourceId(v) {
    if (v == null || v === "") return null;
    const id = Number(v); if (!Number.isInteger(id) || !db.prepare("SELECT 1 FROM resources WHERE id=?").get(id)) throw new U.HttpError(400, "Agenda inconnu.");
    return id;
  }
  async function checkUrl(url) {
    try { const u = normalizeUrl(url); u.username = ""; u.password = ""; await checkTarget(u, allowPrivate()); }
    catch (e) { throw new U.HttpError(400, e instanceof BusyError ? e.message : "URL refusée."); }
  }
  async function add(b, ctx) {
    if (num(db.prepare("SELECT COUNT(*) c FROM calendars_external").get().c) >= MAX_CALENDARS) throw new U.HttpError(409, `${MAX_CALENDARS} calendriers au maximum.`);
    const label = U.clean(b.label, 80); if (label.length < 1) throw new U.HttpError(400, "Libellé requis.");
    const rid = resourceId(b.resource_id), url = String(b.url || "").trim();
    await checkUrl(url);
    const r = db.prepare("INSERT INTO calendars_external(label,url_enc,resource_id,active,created_at) VALUES(?,?,?,?,?)").run(label, U.encrypt(cfg.secret, url), rid, b.active === false ? 0 : 1, Date.now());
    const id = num(r.lastInsertRowid);
    audit.log(ctx, "busy.created", { type: "calendar_external", id }, { label, resource_id: rid });
    return settings.get("busy_enabled") ? syncOne(id) : view(get(id));
  }
  async function update(id, b, ctx) {
    const row = get(id); if (!row) throw new U.HttpError(404, "Calendrier introuvable.");
    const f = {};
    if (b.label !== undefined) { f.label = U.clean(b.label, 80); if (!f.label) throw new U.HttpError(400, "Libellé requis."); }
    if (b.resource_id !== undefined) f.resource_id = resourceId(b.resource_id);
    if (b.active !== undefined) f.active = b.active ? 1 : 0;
    if (b.url) { await checkUrl(String(b.url).trim()); f.url_enc = U.encrypt(cfg.secret, String(b.url).trim()); }
    const keys = Object.keys(f);
    if (keys.length) db.prepare(`UPDATE calendars_external SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`).run(...keys.map((k) => f[k]), id);
    audit.log(ctx, "busy.updated", { type: "calendar_external", id }, { fields: keys.map((k) => (k === "url_enc" ? "url" : k)) });
    if (f.url_enc && settings.get("busy_enabled")) return syncOne(id);
    return view(get(id));
  }
  function remove(id, ctx) {
    const row = get(id); if (!row) throw new U.HttpError(404, "Calendrier introuvable.");
    db.prepare("DELETE FROM calendars_external WHERE id=?").run(id); nextAt.delete(id);
    audit.log(ctx, "busy.deleted", { type: "calendar_external", id }, { label: row.label });
    return { deleted: true };
  }
  /** Teste une URL sans l'enregistrer. */
  async function test(url) {
    try {
      const r = parseICS(await fetchICS(String(url || "").trim(), { allowPrivate: allowPrivate() }), parseOpts());
      return { ok: true, events: r.events.filter((e) => e.transp === "OPAQUE").length, truncated: r.truncated };
    } catch (e) { return { ok: false, error: e instanceof BusyError ? e.message : "Échec du test." }; }
  }
  const staleCount = () => db.prepare("SELECT * FROM calendars_external WHERE active=1").all().filter(staleOf).length;
  return { list, view, add, update, remove, syncOne, tick, test, staleCount };
}

function register(app, router) {
  const { auth, audit, limiter, settings } = app;
  const A = (c, perm) => { const ctx = auth.need(c, perm); if (c.token) throw new U.HttpError(403, "Réservé à la session web."); return ctx; };
  router.get("/api/admin/busy", (c) => {
    A(c, "config:write");
    const items = app.busy.list();
    c.json(200, { enabled: settings.get("busy_enabled"), refresh_min: settings.get("busy_refresh_min"), allow_private: settings.get("busy_allow_private"), stale: items.filter((x) => x.stale).length, items });
  });
  router.post("/api/admin/busy/calendars", async (c) => { const ctx = A(c, "config:write"); c.json(201, await app.busy.add(c.body || {}, ctx)); });
  router.patch("/api/admin/busy/calendars/:id", async (c) => { const ctx = A(c, "config:write"); c.json(200, await app.busy.update(+c.params.id, c.body || {}, ctx)); });
  router.delete("/api/admin/busy/calendars/:id", (c) => { const ctx = A(c, "config:write"); c.json(200, app.busy.remove(+c.params.id, ctx)); });
  router.post("/api/admin/busy/calendars/:id/sync", async (c) => {
    const ctx = A(c, "config:write");
    if (!limiter.hit("busy-sync:" + c.user.id, 30, 600000)) throw new U.HttpError(429, "Trop d'essais.");
    c.json(200, await app.busy.syncOne(+c.params.id, ctx));
  });
  router.post("/api/admin/busy/test", async (c) => {
    const ctx = A(c, "config:write");
    if (!limiter.hit("busy-test:" + c.user.id, 20, 600000)) throw new U.HttpError(429, "Trop d'essais.");
    const r = await app.busy.test((c.body || {}).url);
    audit.log(ctx, "busy.tested", {}, { ok: r.ok, events: r.events }); // l'URL n'est jamais journalisée
    c.json(200, r);
  });
}
module.exports = { make, register, parseICS, fetchICS, checkTarget, normIp, BusyError };
