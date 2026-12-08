"use strict";
const crypto = require("node:crypto");

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const rand = (n = 32) => crypto.randomBytes(n).toString("base64url");
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const hmac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

/* ---------- mots de passe (scrypt) ---------- */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${h.toString("base64")}`;
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [kind, s, h] = stored.split("$");
  if (kind !== "scrypt") return false;
  const calc = crypto.scryptSync(pw, Buffer.from(s, "base64"), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(calc, Buffer.from(h, "base64"));
}
function passwordProblem(pw) {
  if (typeof pw !== "string" || pw.length < 12) return "Le mot de passe doit faire au moins 12 caractères.";
  if (pw.length > 200) return "Mot de passe trop long.";
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return "Le mot de passe doit contenir des lettres et des chiffres.";
  return null;
}

/* ---------- TOTP (RFC 6238) ---------- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32enc(buf) {
  let bits = "", out = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}
function b32dec(str) {
  let bits = "";
  for (const c of str.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error("base32");
    bits += i.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totpAt(secret, t = Date.now()) {
  const counter = Math.floor(t / 30000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", b32dec(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, "0");
}
function totpVerify(secret, code, t = Date.now()) {
  code = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return false;
  for (const d of [-1, 0, 1]) if (safeEqual(totpAt(secret, t + d * 30000), code)) return true;
  return false;
}
const newTotpSecret = () => b32enc(crypto.randomBytes(20));

/* ---------- chiffrement symétrique (secrets au repos) ---------- */
function encKey(secret) { return crypto.createHash("sha256").update("enc:" + secret).digest(); }
function encrypt(secret, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", encKey(secret), iv);
  const ct = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `v1.${b64u(iv)}.${b64u(c.getAuthTag())}.${b64u(ct)}`;
}
function decrypt(secret, blob) {
  const [v, iv, tag, ct] = String(blob).split(".");
  if (v !== "v1") throw new Error("format");
  const d = crypto.createDecipheriv("aes-256-gcm", encKey(secret), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

/** Déchiffrement tolérant : null si le secret applicatif a changé ou si la valeur est altérée (jamais d'exception). */
function tryDecrypt(secret, blob) { try { return decrypt(secret, blob); } catch { return null; } }

/* ---------- fuseaux horaires (Intl, sans dépendance) ---------- */
const dtfCache = new Map();
function dtf(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
    dtfCache.set(tz, f);
  }
  return f;
}
function validTz(tz) { try { dtf(tz); return true; } catch { return false; } }
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function localParts(ms, tz) {
  const o = {};
  for (const p of dtf(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, wd: WD[o.weekday] };
}
function tzOffsetMin(ms, tz) {
  const p = localParts(ms, tz);
  return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000) / 60000;
}
/** instant UTC (ms) correspondant à une heure murale dans tz */
function zonedToUtc(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - tzOffsetMin(guess, tz) * 60000;
  t = guess - tzOffsetMin(t, tz) * 60000;
  return t;
}
const pad = (n) => String(n).padStart(2, "0");
function dateStr(p) { return `${p.y}-${pad(p.m)}-${pad(p.d)}`; }
function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}
function addDays(p, n) {
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
function weekdayOf(p) { return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); }

/* ---------- divers ---------- */
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
/** Adresse prête pour SMTP sans SMTPUTF8 : partie locale ASCII exigée (400 sinon), domaine converti en punycode. */
function asciiEmail(e) {
  const i = e.lastIndexOf("@"), local = e.slice(0, i), domain = e.slice(i + 1);
  if (/[^\x00-\x7f]/.test(local)) throw new HttpError(400, "err.email_ascii");
  const d = /[^\x00-\x7f]/.test(domain) ? require("node:url").domainToASCII(domain) : domain;
  if (!d) throw new HttpError(400, "err.email_invalid");
  return local + "@" + d;
}
const validEmail = (e) => typeof e === "string" && e.length <= 254 && EMAIL_RE.test(e);
// contrôles C0, et contrôles bidirectionnels (U+061C, U+200E/F, U+202A-E, U+2066-9) qui permettent d'usurper un affichage
const clean = (s, max = 500) => (typeof s === "string" ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, max) : "");
/** Comme clean, mais refuse (400) un texte trop long au lieu de le tronquer en silence. */
function cleanStrict(s, max, errKey) { const v = clean(s, 1000000); if (v.length > max) throw new HttpError(400, errKey, undefined, { max }); return v; }
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** `message` est soit un texte, soit une clé `err.xxx` : `e.message` porte alors la version française (appels internes, MCP), `e.key` la clé que le serveur HTTP traduit selon la langue de la requête. */
class HttpError extends Error {
  constructor(status, message, extra, vars) {
    const I = require("./i18n"), key = I.isKey(message) ? message : null;
    super(key ? I.t(I.FALLBACK, key, vars) : message);
    this.status = status; this.extra = extra; this.vars = vars; this.key = key;
  }
}
const csvCell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

module.exports = { b64u, rand, sha256, hmac, safeEqual, hashPassword, verifyPassword, passwordProblem, totpAt, totpVerify, newTotpSecret, b32enc, b32dec, encrypt, decrypt, tryDecrypt, localParts, tzOffsetMin, zonedToUtc, validTz, dateStr, parseDate, addDays, weekdayOf, pad, validEmail, clean, esc, HttpError, csvCell, cleanStrict, asciiEmail };
