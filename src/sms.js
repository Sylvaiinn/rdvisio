"use strict";
// Messages courts (« SMS » au sens large) par webhook sortant générique : aucune passerelle nommée.
// Réutilise le mécanisme des webhooks (hooks.js) : garde SSRF, signature HMAC-SHA256, délai, reprises espacées.
// Corps JSON fixe : { to, text, lang, event, booking_ref }. Le journal (table sms_queue) ne contient ni numéro ni texte :
// la charge utile est chiffrée tant que l'envoi est en attente, puis effacée dès qu'il est terminé (envoyé ou abandonné).
const U = require("./util");
const I = require("./i18n");
const E = require("./emailtpl");
const { num } = require("./db");

const TYPES = ["confirmation", "reminder", "cancellation", "moved"];
const MAX_LEN = 320;
const DAY = 864e5;

/** Numéro -> E.164 simple (+ et 8 à 15 chiffres, sans 0 initial), ou null. « 00 » international accepté ; numéro national sans indicatif refusé. */
function normalizePhone(raw) {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!/^[+\d][\d\s().\-]*$/.test(s) || s.length > 30) return null;
  const plus = s[0] === "+";
  let d = s.replace(/\D/g, "");
  if (!plus) { if (!d.startsWith("00")) return null; d = d.slice(2); }
  return /^[1-9]\d{7,14}$/.test(d) ? "+" + d : null;
}

function make(app) {
  const { db, settings, cfg, audit } = app;
  const store = () => settings.raw("sms") || {};
  const tplStore = () => settings.raw("sms_templates") || {};
  const secretOf = (c) => (c.secret_enc ? U.tryDecrypt(cfg.secret, c.secret_enc) ?? "" : "");
  const secretUnreadable = () => { const c = store(); return !!c.secret_enc && U.tryDecrypt(cfg.secret, c.secret_enc) === null; };
  // secret de signature illisible : envoi suspendu (un message mal signé serait refusé par le récepteur) jusqu'à ressaisie
  const enabled = () => !!settings.get("sms_enabled") && !!store().url && !secretUnreadable();

  /** Modèle effectif : texte d'usine de la langue < modèle de l'établissement. */
  function template(type, lang) {
    const ov = (tplStore()[type] || {})[lang];
    return typeof ov === "string" && ov.trim() ? ov : I.t(lang, "sms.tpl." + type);
  }
  const normalizeText = (v) => {
    if (typeof v !== "string") throw new U.HttpError(400, "err.tpl_invalid");
    return E.normalizeField(v, "sms");
  };
  /** Rendu : jetons à liste blanche (mêmes que les courriels), valeurs jamais évaluées, coupé à 320 caractères. */
  function render(tplText, vals) {
    const out = E.renderPlain(tplText, Object.assign(Object.create(null), vals)).replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").replace(/[ \t]+/g, " ").trim();
    return Array.from(out).slice(0, MAX_LEN).join("");
  }
  function compose(type, b, { lang, token, template: tpl, extra } = {}) {
    lang = lang || app.L.pick(b.lang);
    const vals = app.mail.values(b, lang, extra);
    if (token) {
      const m = `${cfg.publicUrl}/booking/${token}`;
      Object.assign(vals, { manage_url: m, cancel_url: m + "?do=cancel", move_url: m + "?do=move", calendar_url: m + "/ics" });
    }
    vals.details = "";
    return { lang, text: render(tpl !== undefined ? tpl : template(type, lang), vals) };
  }

  const ins = db.prepare("INSERT INTO sms_queue(ref,event,payload_enc,next_at,created_at) VALUES(?,?,?,?,?)");
  /** Met un message en file. Aucun envoi sans fonction active, URL configurée, consentement ET numéro valide. */
  function notify(type, b, opts = {}) {
    try {
      if (!TYPES.includes(type) || !b || !enabled() || !b.sms_consent || b.status === undefined) return false;
      const to = normalizePhone(b.phone);
      if (!to) return false;
      const m = compose(type, b, opts);
      if (!m.text) return false;
      const payload = { to, text: m.text, lang: m.lang, event: type, booking_ref: b.ref };
      ins.run(b.ref, type, U.encrypt(cfg.secret, JSON.stringify(payload)), Date.now(), Date.now());
      return true;
    } catch (e) { process.stderr.write(JSON.stringify({ type: "sms_error", error: String(e.message).slice(0, 200) }) + "\n"); return false; }
  }

  async function send(url, secret, payloadObj) {
    return app.hooks.post(url, secret, JSON.stringify(payloadObj), "sms", cfg.allowPrivateWebhooks);
  }
  async function deliver() {
    if (!enabled()) return 0;
    const c = store(), secret = secretOf(c);
    const rows = db.prepare("SELECT * FROM sms_queue WHERE status='pending' AND next_at <= ? ORDER BY id LIMIT 20").all(Date.now());
    for (const d of rows) {
      let code = null, err = null;
      try { code = await send(c.url, secret, JSON.parse(U.decrypt(cfg.secret, d.payload_enc))); } catch (e) { err = String(e.message).slice(0, 200); }
      const ok = code >= 200 && code < 300, attempts = d.attempts + 1, final = ok || attempts >= app.hooks.MAX_ATTEMPTS;
      db.prepare("UPDATE sms_queue SET attempts=?, http_code=?, error=?, status=?, next_at=?, payload_enc=CASE WHEN ? THEN NULL ELSE payload_enc END WHERE id=?")
        .run(attempts, code, err || (ok ? null : `HTTP ${code}`), ok ? "ok" : final ? "failed" : "pending", app.hooks.retryAt(attempts), final ? 1 : 0, d.id);
    }
    return rows.length;
  }
  /** RGPD : retire de la file (et du journal) les messages liés à ces références de réservation. */
  function forget(refs) { let n = 0; for (const r of refs || []) n += num(db.prepare("DELETE FROM sms_queue WHERE ref=?").run(r).changes); return n; }
  function purge() { db.prepare("DELETE FROM sms_queue WHERE created_at < ?").run(Date.now() - 14 * DAY); }

  /** Configuration : URL https (garde SSRF identique aux webhooks) + secret facultatif chiffré, jamais renvoyé. */
  async function setConfig({ url, secret, clearSecret }) {
    const prev = store();
    if (url === undefined) url = prev.url || "";
    if (typeof url !== "string" || url.length > 500) throw new U.HttpError(400, "err.sms_url");
    url = url.trim();
    let secret_enc = prev.secret_enc || null;
    if (clearSecret) secret_enc = null;
    if (secret !== undefined && secret !== null && secret !== "") {
      if (typeof secret !== "string" || secret.length < 8 || secret.length > 200 || /[\r\n]/.test(secret)) throw new U.HttpError(400, "err.sms_secret");
      secret_enc = U.encrypt(cfg.secret, secret);
    }
    if (!url) { settings.put("sms", { url: "", secret_enc: null }); return view(); }
    let u;
    try { u = new URL(url); } catch { throw new U.HttpError(400, "err.sms_url"); }
    if (u.protocol !== "https:" || u.username || u.password || !/^[^\s"'<>]+$/.test(url)) throw new U.HttpError(400, "err.sms_url");
    try { await app.hooks.guard(url, cfg.allowPrivateWebhooks); } catch { throw new U.HttpError(400, "err.sms_url_private"); }
    settings.put("sms", { url, secret_enc });
    return view();
  }
  const view = () => { const c = store(), bad = secretUnreadable(); return { url: c.url || "", secret_set: !!c.secret_enc && !bad, ...(bad ? { secret_unreadable: true, message: "Secret illisible, ressaisissez-le." } : {}) }; };

  /** Envoi de test immédiat vers un numéro saisi (hors file, hors consentement : c'est le numéro de l'administrateur). */
  async function test(to, text, lang) {
    const n = normalizePhone(to);
    if (!n) throw new U.HttpError(400, "err.sms_phone");
    const c = store();
    if (!settings.get("sms_enabled") || !c.url || secretUnreadable()) throw new U.HttpError(409, "err.sms_not_ready");
    try {
      const code = await send(c.url, secretOf(c), { to: n, text, lang, event: "test", booking_ref: "TEST" });
      return { ok: code >= 200 && code < 300, http_code: code };
    } catch (e) { return { ok: false, error: String(e.message).slice(0, 200) }; }
  }
  const queue = () => db.prepare("SELECT id,ref,event,status,attempts,http_code,error,created_at FROM sms_queue ORDER BY id DESC LIMIT 50").all();

  return { secretUnreadable, TYPES, MAX_LEN, normalizePhone, template, normalizeText, render, compose, notify, deliver, forget, purge, setConfig, view, test, queue, enabled,
    pending: () => num(db.prepare("SELECT COUNT(*) c FROM sms_queue WHERE status='pending'").get().c) };
}
module.exports = { make, normalizePhone, TYPES, MAX_LEN };
