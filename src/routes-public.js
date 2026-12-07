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
    location: s.location, location_detail: s.location_detail, visio: s.visio_mode !== "none", capacity: s.capacity, require_phone: !!s.require_phone,
    questions: JSON.parse(s.questions || "[]"), color: s.color, max_days_ahead: s.max_days_ahead,
    cancel_limit_hours: P.cancelLimitHours(s, settings), notice_hours: Math.ceil(P.noticeMin(s) / 60),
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

  router.get("/healthz", (c) => { db.prepare("SELECT 1").get(); c.json(200, { ok: true }); });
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
    c.json(200, { lang, default: app.L.defLang(), langs: I.langs(), intl: I.intl(lang), messages: I.bundle(lang) });
  });
  router.get("/api/public/config", (c) => {
    const s = settings.all();
    const services = db.prepare("SELECT * FROM services WHERE active=1 ORDER BY position,id").all().map(svcPublic);
    c.json(200, {
      lang: c.lang, langs: I.langs(), name: brandName(), tagline: app.L.text("tagline", c.lang), logo_url: s.logo_url, color: s.brand_color, tz: s.tz, locale: s.locale, vocab: app.L.vocab(c.lang), footer: s.footer, legal_url: s.legal_url,
      enabled: s.public_enabled, email: !!app.mail.smtpConfig(), powered_by: s.show_powered_by, waitlist: s.waitlist_enabled, services, ticket: ticket(),
      needs_setup: num(db.prepare("SELECT COUNT(*) c FROM users").get().c) === 0,
      auth: { local: cfg.localAuth, providers: app.sso.publicProviders() },
    });
  });

  router.get("/api/public/services/:slug/slots", (c) => {
    const s = serviceBySlug(c.params.slug);
    if (!settings.get("public_enabled")) throw new U.HttpError(403, "err.booking_closed");
    const from = c.query.from || U.dateStr(U.localParts(Date.now(), settings.get("tz")));
    const list = slots.getSlots(s, from, +c.query.days || 14);
    c.json(200, { tz: settings.get("tz"), slots: list.map((x) => ({ start: x.start, end: x.end, spots: s.capacity > 1 ? x.spots : undefined })) });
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
    const r = bookings.create({ actorType: "public", ip: c.ip, label: String(b.email || "").toLowerCase() }, { service: s, start: b.start, name: b.name, email: b.email, phone: b.phone, notes: b.notes, answers: b.answers, lang: I.normalize(b.lang) || c.lang, clientTz: b.client_tz }, { source: "public" });
    c.json(201, { ref: r.booking.ref, token: r.token, manage_url: `${cfg.publicUrl}/booking/${r.token}`, booking: pubBooking(r.booking), message: app.L.text("confirm_text", r.booking.lang) });
  });

  function pubBooking(v) {
    const sv = db.prepare("SELECT * FROM services WHERE id=?").get(v.service.id);
    const lim = P.cancelLimitHours(sv, settings);
    return {
      ref: v.ref, lang: v.lang, client_tz: v.client_tz, status: v.status, start: v.start, end: v.end, name: v.name, email: v.email, phone: v.phone, visio_url: v.visio_url, service: v.service,
      can_modify: v.status === "confirmed" && v.start > Date.now() && (!lim || v.start - Date.now() >= lim * 3600000), cancel_limit_hours: lim,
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
    c.json(200, { tz: settings.get("tz"), slots: slots.getSlots(s, from, +c.query.days || 14, { ignoreBooking: raw.id }).map((x) => ({ start: x.start, end: x.end })) });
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
    const r = app.rgpd.erase({ actorType: "public" }, raw.email, { source: "client" });
    c.json(200, { ok: true, mode: r.mode, bookings: r.bookings });
  });
  router.get("/booking/:token/ics", (c) => {
    const raw = byToken(c);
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
    const email = U.clean(b.email, 254).toLowerCase(), name = U.clean(b.name, 120);
    if (!U.validEmail(email) || name.length < 2 || !U.parseDate(b.date)) throw new U.HttpError(400, "err.invalid_info");
    if (db.prepare("SELECT 1 FROM waitlist WHERE service_id=? AND date=? AND email=? AND notified_at IS NULL").get(s.id, b.date, email)) return c.json(200, { ok: true });
    db.prepare("INSERT INTO waitlist(service_id,date,name,email,created_at,lang) VALUES(?,?,?,?,?,?)").run(s.id, b.date, name, email, Date.now(), I.normalize(b.lang) || c.lang);
    app.audit.log({ actorType: "public", ip: c.ip, label: email }, "waitlist.joined", { type: "service", id: s.id }, { date: b.date });
    c.json(201, { ok: true });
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
