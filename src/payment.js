"use strict";
// Acompte / paiement par lien externe. L'application ne connaît AUCUN fournisseur de paiement : l'administrateur colle un
// lien (Stripe, Mollie, PayPal, virement…) par service ; la réservation reste « en attente de paiement » (pending_payment)
// jusqu'à ce que l'administrateur la marque payée, ou qu'un webhook entrant signé (HMAC-SHA256) le fasse.
// Désactivé par défaut (réglage payment_enabled) : aucun comportement ne change tant qu'il n'est pas activé.
const crypto = require("node:crypto");
const I = require("./i18n");
const U = require("./util");
const { tx } = require("./db");

const SECRET_KEY = "payment_secret_enc";
const TOLERANCE_MS = 5 * 60000;
const HTTPS_URL = /^https:\/\/[^\s"'<>]+$/;

function make(app) {
  const { db, settings, cfg, limiter } = app;
  const seen = new Map(); // signature -> instant (anti-rejeu, fenêtre = tolérance)

  const enabled = () => !!settings.get("payment_enabled");
  /** Un service est payable si le paiement est activé globalement ET qu'il porte un lien. */
  const payable = (service) => enabled() && !!service && !!service.payment_url;
  /** Instant d'expiration d'une réservation créée à `now` (null = jamais). */
  const expiryFrom = (now) => { const m = settings.get("payment_expiry_min"); return m > 0 ? now + m * 60000 : null; };
  const validUrl = (u) => typeof u === "string" && u.length <= 1000 && HTTPS_URL.test(u);

  /** Montant demandé : acompte si renseigné, sinon prix complet (× places). Informatif seulement. */
  function amountOf(service, seats = 1) {
    const dep = service.deposit_cents || 0;
    return dep > 0 ? { cents: dep, deposit: true } : { cents: (service.price_cents || 0) * (seats || 1), deposit: false };
  }

  /** Lien de paiement d'une réservation : {ref}, {email} (encodé URL) et {amount_cents} remplacés ; toute autre accolade reste telle quelle. */
  function expandUrl(url, v, service) {
    const a = amountOf(service, v.seats);
    const vars = { ref: String(v.ref || ""), email: encodeURIComponent(String(v.email || "")), amount_cents: String(a.cents) };
    return String(url).replace(/\{(ref|email|amount_cents)\}/g, (_, k) => vars[k]);
  }

  /* ---------- secret du webhook entrant ---------- */
  function secret() {
    const enc = settings.raw(SECRET_KEY);
    if (!enc) return null;
    try { return U.decrypt(cfg.secret, enc); } catch { return null; }
  }
  const webhookEnabled = () => enabled() && !!secret();
  function generateSecret() { const s = "whsec_" + U.rand(32); settings.put(SECRET_KEY, U.encrypt(cfg.secret, s)); seen.clear(); return s; }
  function revokeSecret() { settings.del(SECRET_KEY); seen.clear(); }
  const hasSecret = () => !!secret(); // secret illisible = non configuré (à régénérer)
  const secretUnreadable = () => !!settings.raw(SECRET_KEY) && !secret();

  /** Signature attendue : HMAC-SHA256 hex de « <timestamp>.<corps brut> » (le timestamp est donc signé avec le corps). */
  const sign = (sec, ts, body) => crypto.createHmac("sha256", sec).update(`${ts}.`).update(body).digest("hex");

  /** Vérifie un appel entrant ; lève HttpError(401) sans jamais dire quel contrôle a échoué. */
  function verify({ signature, timestamp, body, now = Date.now() }) {
    const bad = () => new U.HttpError(401, "err.pay_signature");
    const sec = secret();
    if (!sec) throw new U.HttpError(404, "err.not_found");
    let ts = Number(timestamp);
    if (!Number.isFinite(ts) || ts <= 0) throw bad();
    if (ts < 1e11) ts *= 1000; // secondes -> millisecondes
    const sig = String(signature || "").replace(/^sha256=/i, "").trim().toLowerCase();
    const expected = sign(sec, String(timestamp).trim(), body);
    // comparaison à temps constant (longueurs égales : hex de 64 caractères)
    const ok = /^[0-9a-f]{64}$/.test(sig) && crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"));
    if (!ok) throw bad();
    if (Math.abs(now - ts) > TOLERANCE_MS) throw bad();
    for (const [k, v] of seen) if (now - v > TOLERANCE_MS * 2) seen.delete(k);
    if (seen.has(expected)) throw bad(); // rejeu
    seen.set(expected, now);
    return true;
  }

  /* ---------- transitions ---------- */
  /** pending_payment -> confirmed. Idempotent si la réservation est déjà confirmée. Envoie la confirmation définitive (+ ICS). */
  function markPaid(ctx, id, { via = "admin", now = Date.now() } = {}) {
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (!b) throw new U.HttpError(404, "err.booking_not_found");
    if (b.status === "confirmed" && b.paid_at) return { booking: app.bookings.getById(id), already: true };
    if (b.status !== "pending_payment") throw new U.HttpError(409, "err.payment_not_pending");
    const service = app.bookings.getService(b.service_id);
    if (b.payment_expires_at && b.payment_expires_at <= now) {
      // délai dépassé mais pas encore libéré par la tâche périodique : on ne confirme que si le créneau est toujours libre
      tx(db, () => { if (!app.slots.check(service, b.start_ts, { force: true, ignoreBooking: id, seats: b.seats || 1 })) throw new U.HttpError(409, "err.slot_retaken"); });
    }
    let token = null;
    if (b.token_enc) { try { token = U.decrypt(cfg.secret, b.token_enc); } catch { token = null; } }
    db.prepare("UPDATE bookings SET status='confirmed', paid_at=?, payment_expires_at=NULL, token_enc=NULL, seq=seq+1, updated_at=? WHERE id=?").run(now, now, id);
    const v = app.bookings.getById(id);
    app.audit.log(ctx, "booking.paid", { type: "booking", id }, { ref: v.ref, via });
    app.hooks.emit("booking.paid", { booking: v, via });
    app.hooks.emit("booking.status", { booking: v });
    app.mail.bookingConfirmation(v, token);
    return { booking: v, already: false };
  }

  /** Paiement reçu pour une réservation déjà annulée (retenue expirée) : on ne la rétablit jamais d'office. Idempotent. */
  function recordLate(ctx, b, { via = "webhook" } = {}) {
    if (b.late_payment) return { booking: app.bookings.getById(b.id), already: true };
    db.prepare("UPDATE bookings SET late_payment=1, updated_at=? WHERE id=?").run(Date.now(), b.id);
    const v = app.bookings.getById(b.id);
    app.audit.log(ctx, "payment.late", { type: "booking", id: b.id }, { ref: v.ref, via });
    const n = settings.get("notify_email");
    if (n) {
      const lang = app.L.defLang();
      const m = app.mail.plain(lang, I.t(lang, "mail.late_pay.subject", { ref: v.ref }), [I.t(lang, "mail.late_pay.body", { ref: v.ref, name: v.name })], { rows: app.mail.detailRows(v, lang) });
      app.mail.queue(n, m.subject, m.text, { html: m.html, kind: "notification" });
    }
    return { booking: v, already: false };
  }

  /** Rétablit une réservation annulée dont le paiement est arrivé après expiration : confirmée et payée si le créneau est encore libre. */
  function restorePaid(ctx, id, { via = "admin", now = Date.now() } = {}) {
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (!b) throw new U.HttpError(404, "err.booking_not_found");
    if (b.status !== "cancelled") throw new U.HttpError(409, "err.restore_not_cancelled");
    const service = app.bookings.getService(b.service_id);
    tx(db, () => {
      const hit = service && app.slots.check(service, b.start_ts, { force: true, ignoreBooking: id, seats: b.seats || 1 });
      if (!hit) throw new U.HttpError(409, "err.restore_slot_taken");
      db.prepare("UPDATE bookings SET resource_id=? WHERE id=?").run(hit.resource_id, id);
      app.bookings.setRids(id, hit.resource_ids || [hit.resource_id]);
      db.prepare("UPDATE bookings SET status='confirmed', paid_at=?, payment_expires_at=NULL, late_payment=0, cancelled_at=NULL, cancel_reason='', seq=seq+1, updated_at=? WHERE id=?").run(now, now, id);
    });
    const v = app.bookings.getById(id);
    app.audit.log(ctx, "booking.restored_paid", { type: "booking", id }, { ref: v.ref, via });
    app.hooks.emit("booking.paid", { booking: v, via });
    app.hooks.emit("booking.status", { booking: v });
    app.waitlist.onBooked(db.prepare("SELECT * FROM bookings WHERE id=?").get(id), { now });
    app.mail.bookingConfirmation(v, null); // le lien de gestion d'origine n'est plus récupérable : confirmation sans lien
    return v;
  }

  /** Tâche périodique : libère les créneaux dont le délai de paiement est dépassé (annulation + liste d'attente via cancel → onFreed). */
  function sweep(now = Date.now()) {
    const rows = db.prepare("SELECT id FROM bookings WHERE status='pending_payment' AND payment_expires_at IS NOT NULL AND payment_expires_at <= ? ORDER BY id").all(now);
    let expired = 0;
    for (const r of rows) {
      try {
        app.bookings.cancel({ actorType: "system" }, r.id, I.t(app.L.defLang(), "pay.expired_reason"), { by: "system" });
        expired++;
      } catch (e) { if (!(e instanceof U.HttpError)) throw e; }
    }
    if (expired) app.audit.log({ actorType: "system" }, "payment.expired", {}, { count: expired });
    return { expired };
  }

  /** Données de paiement montrées au client tant que la réservation n'est pas payée (jamais pour une réservation annulée). */
  function clientView(v, service) {
    if (!v || v.status !== "pending_payment" || !service || !service.payment_url) return null;
    const a = amountOf(service, v.seats);
    return { url: expandUrl(service.payment_url, v, service), note: service.payment_note || "", amount_cents: a.cents, is_deposit: a.deposit, currency: service.currency, expires_at: v.payment_expires_at || null };
  }

  /* ---------- routes ---------- */
  function register(router) {
    // webhook entrant : désactivé (404) tant qu'aucun secret n'est généré
    router.post("/api/public/payment/confirm", (c) => {
      if (!webhookEnabled()) throw new U.HttpError(404, "err.not_found");
      // limitation de débit : toutes les tentatives comptent, avant tout calcul de signature
      if (!limiter.hit("pay:ip:" + c.ip, 30, 60000) || !limiter.hit("pay:all", 300, 60000)) throw Object.assign(new U.HttpError(429, "err.too_many_requests"), { retryAfter: 60 });
      verify({ signature: c.headers["x-payment-signature"], timestamp: c.headers["x-payment-timestamp"], body: c.raw || Buffer.alloc(0) });
      const ref = c.body && typeof c.body.ref === "string" ? c.body.ref.trim().toUpperCase() : "";
      const row = ref && db.prepare("SELECT id FROM bookings WHERE ref=?").get(ref);
      if (!row) throw new U.HttpError(404, "err.booking_not_found");
      const wctx = { actorType: "system", label: "payment-webhook", ip: c.ip };
      const cur = db.prepare("SELECT * FROM bookings WHERE id=?").get(row.id);
      if (cur.status === "cancelled" && !cur.paid_at && cur.payment_expires_at && cur.cancelled_at >= cur.payment_expires_at) { // paiement tardif : 200 pour que le prestataire n'insiste pas, décision laissée à l'administrateur
        const r = recordLate(wctx, cur);
        return c.json(200, { ok: true, ref, status: r.booking.status, already: r.already, late_payment: true });
      }
      const r = markPaid(wctx, row.id, { via: "webhook" });
      c.json(200, { ok: true, ref, status: r.booking.status, already: r.already });
    }, { bodyLimit: 8192 });
  }

  return { enabled, payable, expiryFrom, validUrl, amountOf, generateSecret, revokeSecret, hasSecret, secretUnreadable, webhookEnabled, sign, verify, markPaid, recordLate, restorePaid, expandUrl, sweep, clientView, register };
}
module.exports = { make, HTTPS_URL };
