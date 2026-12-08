"use strict";
const I = require("./i18n");
const path = require("node:path");
const U = require("./util");
const { num } = require("./db");
const P = require("./policies");

function register(app, router) {
  const { cfg, db, settings, slots, bookings, limiter } = app;
  const pub = path.join(__dirname, "..", "public");
  const usedNonces = new Map();

  const brandName = () => settings.get("brand_name") || cfg.appName;
  const svcPublic = (s) => ({
    slug: s.slug, name: s.name, description: s.description, duration_min: s.duration_min, price_cents: s.price_cents, currency: s.currency,
    location: s.location, location_detail: s.location_detail, visio: s.visio_mode !== "none", capacity: s.capacity, max_seats: Math.max(1, Math.min(s.max_seats || 1, s.capacity || 1)), require_phone: !!s.require_phone,
    questions: JSON.parse(s.questions || "[]"), color: s.color, max_days_ahead: s.max_days_ahead,
    cancel_limit_hours: P.cancelLimitHours(s, settings), notice_hours: Math.ceil(P.noticeMin(s) / 60),
    payment: app.payment.payable(s) ? { deposit_cents: s.deposit_cents || 0 } : null, // le lien lui-même n'est montré qu'après la réservation
    ...(s.client_choice && !s.require_all_resources ? { client_choice: true, providers: app.provider.providers(s) } : {}),
  });
  const serviceBySlug = (slug) => {
    const s = db.prepare("SELECT * FROM services WHERE slug=? AND active=1").get(slug);
    if (!s) throw new U.HttpError(404, "err.service_not_found");
    return s;
  };
  function ticket() {
    const issued = Date.now(), nonce = U.rand(9);
    return { issued, nonce, sig: U.hmac(cfg.secret, `t:${issued}.${nonce}`) };
  }
  function checkTicket(t) {
    if (!t || !U.safeEqual(t.sig || "", U.hmac(cfg.secret, `t:${+t.issued}.${t.nonce}`))) throw new U.HttpError(400, "err.form_expired");
    const age = Date.now() - +t.issued;
    if (age < (process.env.TICKET_MIN_MS !== undefined ? +process.env.TICKET_MIN_MS : 3000)) throw new U.HttpError(429, "err.form_too_fast");
    if (age > 2 * 3600000) throw new U.HttpError(400, "err.form_expired");
    for (const [k, v] of usedNonces) if (Date.now() - v > 2 * 3600000) usedNonces.delete(k);
    if (usedNonces.has(t.nonce)) throw new U.HttpError(400, "err.form_used");
    usedNonces.set(t.nonce, Date.now());
  }

  let lastHealth = "";
  const healthLog = (o) => { const k = JSON.stringify(o); if (k !== lastHealth) { lastHealth = k; process.stderr.write(JSON.stringify({ type: "health", ...o }) + "\n"); } }; // une ligne par changement, pas à chaque sonde
  router.get("/healthz", (c) => {
    db.prepare("SELECT 1").get();
    let bad;
    try { bad = app.secrets.unreadable(); } catch (e) { healthLog({ error: "configuration illisible : " + String(e.message).slice(0, 200) }); return c.json(503, { ok: false, error: "config_unreadable" }); }
    // détail (noms seulement) dans le journal ; la réponse publique reste sobre
    if (bad.length) { healthLog({ error: "secrets illisibles (secret applicatif différent ?)", fields: bad }); return c.json(503, { ok: false, error: "secrets_unreadable" }); }
    lastHealth = "";
    c.json(200, { ok: true });
  });
  router.get("/robots.txt", (c) => c.text(200, "User-agent: *\nDisallow: /admin\nDisallow: /booking/\nDisallow: /api/\nDisallow: /ical/\n"));
  for (const p of ["/book", "/book/:slug"]) router.get(p, (c) => c.file(path.join(pub, "book.html")));
  router.get("/booking/:token", (c) => c.file(path.join(pub, "manage.html")));
  router.get("/admin", (c) => c.file(path.join(pub, "admin.html")));
  router.get("/", (c) => c.redirect("/book"));
  router.get("/theme.css", (c) => {
    const col = settings.get("brand_color");
    c.text(200, `:root{--brand:${col};}\n`, "text/css; charset=utf-8", { "cache-control": "no-cache" });
  });

  /** Dictionnaire de la langue demandée (?lang=, sinon Accept-Language, sinon langue de l'établissement), repli fr déjà appliqué. */
  router.get("/api/i18n", (c) => {
    const lang = I.normalize(c.query.lang) || I.negotiate(c.headers["accept-language"], settings.get("locale"));
    c.jsonEtag(200, { lang, default: app.L.defLang(), langs: I.langs(), intl: I.intl(lang), messages: I.bundle(lang) });
  });
  router.get("/api/public/config", (c) => {
    const s = settings.all();
    const services = db.prepare("SELECT * FROM services WHERE active=1 ORDER BY position,id").all().map(svcPublic);
    c.json(200, {
      lang: c.lang, langs: I.langs(), name: brandName(), tagline: app.L.text("tagline", c.lang), logo_url: app.brand.logoUrl(), color: s.brand_color, tz: s.tz, locale: s.locale, vocab: app.L.vocab(c.lang), footer: s.footer, legal_url: s.legal_url,
      enabled: s.public_enabled, email: !!app.mail.smtpConfig(), powered_by: s.show_powered_by, sms: !!s.sms_enabled, waitlist: s.waitlist_enabled, services, ticket: ticket(),
      needs_setup: num(db.prepare("SELECT COUNT(*) c FROM users").get().c) === 0, setup_token_required: !!cfg.setupToken,
      auth: { local: cfg.localAuth, providers: app.sso.publicProviders() },
    });
  });

  router.get("/api/public/services/:slug/slots", (c) => {
    const s = serviceBySlug(c.params.slug);
    if (!settings.get("public_enabled")) throw new U.HttpError(403, "err.booking_closed");
    const from = c.query.from || U.dateStr(U.localParts(Date.now(), settings.get("tz")));
    const seats = Math.max(1, Math.floor(+c.query.seats) || 1);
    let holdId;
    if (c.query.offer) { try { holdId = app.waitlist.holdFor(c.query.offer).id; } catch { /* offre invalide ou expirée : créneaux publics seulement */ } }
    // choix du prestataire : créneaux de cet agenda seulement (400 si l'option est désactivée ou l'agenda n'est pas proposé)
    const only = slots.hasChoice(c.query.resource) ? slots.provider(s, c.query.resource) : undefined;
    const r = slots.getAllSlots(s, from, +c.query.days || 14, { seats, ignoreHold: holdId, onlyResource: only });
    const out = { tz: settings.get("tz"), slots: r.free.map((x) => ({ start: x.start, end: x.end, spots: s.capacity > 1 ? x.spots : undefined })) };
    // créneaux complets (hors fermetures) : permet de proposer la liste d'attente jour par jour
    if (settings.get("waitlist_enabled")) out.full = r.full;
    c.json(200, out);
  });

  router.post("/api/public/bookings", (c) => {
    const b = c.body || {};
    if (!settings.get("public_enabled")) throw new U.HttpError(403, "err.booking_closed");
    if (b.website) { app.audit.log({ actorType: "public", ip: c.ip }, "booking.rejected", {}, { reason: "honeypot" }); throw new U.HttpError(400, "err.rejected"); }
    checkTicket(b.ticket);
    if (!limiter.hit("book:ip:" + c.ip, settings.get("booking_rate_per_hour"), 3600000)) {
      app.audit.log({ actorType: "public", ip: c.ip }, "booking.rejected", {}, { reason: "rate_limit" });
      throw Object.assign(new U.HttpError(429, "err.rate_ip"), { retryAfter: 600 });
    }
    const s = serviceBySlug(String(b.slug || ""));
    if (!limiter.hit("book:svc:" + s.id, 100, 3600000)) throw new U.HttpError(429, "err.service_busy");
    let holdId;
    let provider = slots.hasChoice(b.resource) ? b.resource : undefined;
    if (b.offer) {
      const hold = app.waitlist.holdFor(String(b.offer)); // 410 si l'offre a expiré
      holdId = hold.id;
      // offre d'un inscrit qui avait choisi un prestataire : la place est réservée sur cet agenda (si toujours proposé)
      if (provider === undefined && hold.resource_id != null) { try { slots.provider(s, hold.resource_id); provider = hold.resource_id; } catch { /* plus proposé : réservation sans préférence */ } }
    }
    const r = bookings.create({ actorType: "public", ip: c.ip, label: String(b.email || "").toLowerCase() }, { start: b.start, name: b.name, email: b.email, phone: b.phone, notes: b.notes, answers: b.answers, seats: b.seats, provider, lang: I.normalize(b.lang) || c.lang, clientTz: b.client_tz, smsConsent: b.sms_consent === true }, { source: "public", holdId, serviceRow: s });
    c.json(201, { ref: r.booking.ref, token: r.token, email_status: emailStatus(r.booking), manage_url: `${cfg.publicUrl}/booking/${r.token}`, booking: pubBooking(r.booking), message: app.L.text("confirm_text", r.booking.lang) });
  });

  /** Statut du courriel de confirmation (ou de lien de paiement) : disabled = pas d'envoi de courriels configuré ; sent = envoyé ou en cours d'envoi ;
   *  not_sent = aucun envoi réussi (échec, adresse sans courriel, ou réservation sans message). */
  const qMail = db.prepare("SELECT status FROM outbox WHERE to_addr=? AND kind IN ('confirmation','payment_pending') AND created_at >= ? ORDER BY id DESC LIMIT 1");
  function emailStatus(v) {
    if (!app.mail.smtpConfig()) return "disabled";
    const r = qMail.get(v.email, v.created_at - 1000);
    return r && (r.status === "sent" || r.status === "pending") ? "sent" : "not_sent";
  }
  function pubBooking(v) {
    const sv = db.prepare("SELECT * FROM services WHERE id=?").get(v.service.id);
    const lim = P.cancelLimitHours(sv, settings);
    return {
      ref: v.ref, email_status: emailStatus(v), lang: v.lang, client_tz: v.client_tz, status: v.status, start: v.start, end: v.end, seats: v.seats, total_cents: v.total_cents, name: v.name, email: v.email, phone: v.phone, visio_url: v.status === "pending_payment" ? "" : v.visio_url, provider: v.provider_name ? { name: v.provider_name } : undefined, service: v.service, paid_at: v.paid_at, payment: app.payment.clientView(v, sv),
      can_modify: (v.status === "confirmed" || v.status === "pending_payment") && v.start > Date.now() && (!lim || v.start - Date.now() >= lim * 3600000), cancel_limit_hours: lim,
    };
  }
  function byToken(c) {
    if (!limiter.hit("tok:ip:" + c.ip, 60, 600000)) throw new U.HttpError(429, "err.too_many_requests");
    const raw = bookings.rawByToken(c.params.token);
    if (!raw) throw new U.HttpError(404, "err.booking_not_found");
    return raw;
  }
  router.get("/api/public/bookings/:token", (c) => { const raw = byToken(c); c.json(200, { self_erase: !!settings.get("rgpd_self_erase"), booking: pubBooking(bookings.view(raw)), tz: settings.get("tz"), vocab: app.L.vocab(c.lang), name: brandName(), lang: c.lang, langs: I.langs() }); });
  router.get("/api/public/bookings/:token/slots", (c) => {
    const raw = byToken(c);
    const s = db.prepare("SELECT * FROM services WHERE id=?").get(raw.service_id);
    const from = c.query.from || U.dateStr(U.localParts(Date.now(), settings.get("tz")));
    // réservation faite avec un prestataire choisi : on reste sur cet agenda (jamais de changement silencieux)
    const pinned = bookings.pinnedResource(raw, s);
    const prov = pinned ? (db.prepare("SELECT name FROM resources WHERE id=?").get(pinned) || {}).name : null;
    c.json(200, { tz: settings.get("tz"), ...(prov ? { provider: { name: prov } } : {}), slots: slots.getSlots(s, from, +c.query.days || 14, { ignoreBooking: raw.id, seats: raw.seats || 1, onlyResource: pinned }).map((x) => ({ start: x.start, end: x.end })) });
  });
  router.post("/api/public/bookings/:token/cancel", (c) => {
    const raw = byToken(c);
    const v = bookings.cancel({ actorType: "public", ip: c.ip, label: raw.email }, raw.id, (c.body || {}).reason || "", { byClient: true });
    c.json(200, { booking: pubBooking(v) });
  });
  router.post("/api/public/bookings/:token/move", (c) => {
    const raw = byToken(c);
    const v = bookings.move({ actorType: "public", ip: c.ip, label: raw.email }, raw.id, (c.body || {}).start, { byClient: true, token: c.params.token });
    c.json(200, { booking: pubBooking(v) });
  });
  router.post("/api/public/bookings/:token/erase", (c) => {
    const raw = byToken(c);
    if (!settings.get("rgpd_self_erase")) throw new U.HttpError(403, "err.erase_disabled");
    if (!limiter.hit("erase:ip:" + c.ip, 5, 3600000)) throw new U.HttpError(429, "err.too_many_requests_later");
    if (!(c.body || {}).confirm) throw new U.HttpError(400, "err.confirm_required");
    const code = String((c.body || {}).code || "");
    if (!code) {
      // étape 1 : preuve de propriété. Rien n'est effacé ; un lien à usage limité part vers l'adresse de la réservation
      if (!app.mail.smtpConfig()) throw new U.HttpError(409, "err.erase_no_mail");
      if (!limiter.hit("erase:mail:" + raw.email.toLowerCase(), 3, 3600000)) throw new U.HttpError(429, "err.too_many_requests_later");
      app.mail.eraseConfirm(raw.email, raw.lang, `${cfg.publicUrl}/booking/${c.params.token}?erase=${app.rgpd.eraseToken(raw.email)}`);
      app.audit.log({ actorType: "public", ip: c.ip, label: raw.email.toLowerCase() }, "rgpd.erase_requested", { type: "booking", id: raw.id }, { source: "client" });
      return c.json(202, { ok: true, sent: true });
    }
    // étape 2 : le jeton prouve que l'auteur lit les courriels de cette adresse
    if (!app.rgpd.checkEraseToken(code, raw.email)) throw new U.HttpError(403, "err.erase_link_invalid");
    const r = app.rgpd.erase({ actorType: "public" }, raw.email, { source: "client" });
    c.json(200, { ok: true, mode: r.mode, bookings: r.bookings });
  });
  router.get("/booking/:token/ics", (c) => {
    const raw = byToken(c);
    if (raw.status === "pending_payment") throw new U.HttpError(409, "err.ics_unpaid"); // l'invitation n'existe qu'une fois payé
    const body = app.mail.ics(bookings.view(raw));
    c.text(200, body, `text/calendar; charset=utf-8; method=${/^METHOD:(\w+)/m.exec(body)[1]}`, { "content-disposition": 'attachment; filename="' + I.t(c.lang, "mail.ics.filename") + '"' });
  });

  router.post("/api/public/waitlist", (c) => {
    const b = c.body || {};
    if (b.website) throw new U.HttpError(400, "err.rejected");
    checkTicket(b.ticket);
    if (!settings.get("waitlist_enabled")) throw new U.HttpError(403, "err.waitlist_disabled");
    if (!limiter.hit("wl:ip:" + c.ip, 10, 3600000)) throw new U.HttpError(429, "err.too_many_requests_short");
    const s = serviceBySlug(String(b.slug || ""));
    const r = app.waitlist.join({ actorType: "public", ip: c.ip, label: String(b.email || "").toLowerCase() }, s, { date: b.date, name: b.name, email: b.email, seats: b.seats, provider: b.resource, lang: I.normalize(b.lang) || c.lang });
    c.json(r.created ? 201 : 200, { ok: true });
  });
  // lien personnel (désinscription / offre) reçu dans chaque courriel de liste d'attente
  router.get("/waitlist/:token", (c) => c.file(path.join(pub, "waitlist.html")));
  router.get("/api/public/waitlist/:token", (c) => {
    if (!limiter.hit("wl:tok:" + c.ip, 60, 600000)) throw new U.HttpError(429, "err.too_many_requests");
    const w = app.waitlist.byToken(c.params.token);
    if (!w) throw new U.HttpError(404, "err.link_unknown");
    const sv = db.prepare("SELECT slug,name FROM services WHERE id=?").get(w.service_id);
    const pn = w.resource_id != null ? (db.prepare("SELECT name FROM resources WHERE id=?").get(w.resource_id) || {}).name : null;
    c.json(200, { entry: { status: w.status, date: w.date, expires_at: w.expires_at, seats: w.seats || 1, resource_id: pn ? w.resource_id : undefined, ...(pn ? { provider: { name: pn } } : {}) }, service: sv, tz: settings.get("tz"), name: brandName() });
  });
  router.post("/api/public/waitlist/:token/unsubscribe", (c) => {
    if (!limiter.hit("wl:tok:" + c.ip, 60, 600000)) throw new U.HttpError(429, "err.too_many_requests");
    const v = app.waitlist.unsubscribe(c.params.token);
    c.json(200, { ok: true, status: v.status });
  });

  // flux iCal du professionnel (jeton dans l'URL, régénérable depuis les réglages)
  router.get("/ical/:file", (c) => {
    const tok = settings.get("ical_token");
    const given = c.params.file.replace(/\.ics$/, "");
    if (!tok || !limiter.hit("ical:ip:" + c.ip, 60, 600000) || !U.safeEqual(given, tok)) throw new U.HttpError(404, "err.not_found");
    const rows = bookings.list({ status: "confirmed", from: Date.now() - 7 * 864e5, to: Date.now() + 120 * 864e5, limit: 1000 });
    c.text(200, app.mail.icsFeed(rows), "text/calendar; charset=utf-8; method=PUBLISH");
  });
}
module.exports = { register };
