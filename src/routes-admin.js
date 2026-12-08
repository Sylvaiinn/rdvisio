"use strict";
const crypto = require("node:crypto");
const U = require("./util");
const { tx, num } = require("./db");
const { TEMPLATES } = require("./templates");
const { SCOPES } = require("./auth");
const P = require("./policies");
const Hol = require("./holidays");
const I = require("./i18n");
const E = require("./emailtpl");
const { VALIDATE, INTEGRATION_KEYS } = require("./settings");

const LOCATIONS = ["onsite", "phone", "visio", "customer"];
const VISIO = ["none", "link", "jitsi"];
const slugify = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "service";
const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ""); if (!m || +m[1] > 24 || +m[2] > 59) throw new U.HttpError(400, "Heure invalide (HH:MM)."); return +m[1] * 60 + +m[2]; };
const toHm = (n) => `${U.pad(Math.floor(n / 60))}:${U.pad(n % 60)}`;
const SLOT_STEPS = [5, 10, 15, 20, 30, 60];
/** Pas des créneaux : null (= durée du service) ou 5, 10, 15, 20, 30, 60 minutes. */
const slotStep = (v) => { if (v === null || v === "") return null; const n = Number(v); if (!SLOT_STEPS.includes(n)) throw new U.HttpError(400, "err.slot_step_invalid"); return n; };
const int = (v, min, max, label) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new U.HttpError(400, `${label} invalide (${min} à ${max}).`); return n; };

function register(app, router) {
  const { cfg, db, settings, audit, auth, bookings, limiter } = app;
  const A = (c, perm, opts) => auth.need(c, perm, opts);

  /* ---------- session ---------- */
  router.post("/api/admin/login", (c) => {
    if (!auth.sameOrigin(c)) throw new U.HttpError(403, "Origine refusée.");
    const r = auth.login(c, c.body || {});
    c.json(200, r);
  });
  router.post("/api/admin/logout", (c) => { auth.resolve(c); if (c.user) { if (!auth.sameOrigin(c) || !U.safeEqual(c.headers["x-csrf-token"] || "", c.session.csrf)) throw new U.HttpError(403, "Jeton CSRF invalide."); audit.log(auth.actor(c), "auth.logout", { type: "user", id: c.user.id }); } auth.destroySession(c); c.json(200, { ok: true }); });
  router.get("/api/admin/me", (c) => {
    auth.resolve(c);
    if (!c.user) throw new U.HttpError(401, "Non connecté.");
    c.json(200, { user: auth.pubUser(c.user), csrf: c.session.csrf, app: { name: settings.get("brand_name") || cfg.appName, public_url: cfg.publicUrl, mcp: cfg.mcp, webhooks: cfg.webhooks, smtp: !!app.mail.smtpConfig(), oidc: app.sso.publicProviders().length > 0 } });
  });
  router.post("/api/admin/setup", (c) => {
    if (!auth.sameOrigin(c)) throw new U.HttpError(403, "Origine refusée.");
    if (!limiter.hit("setup:" + c.ip, 10, 600000)) throw new U.HttpError(429, "Trop de tentatives.");
    const b = c.body || {};
    // SETUP_TOKEN défini : la création du propriétaire exige ce secret d'amorçage (comparaison en temps constant)
    if (cfg.setupToken && !U.safeEqual(U.sha256(String(b.setup_token || "")), U.sha256(cfg.setupToken))) {
      audit.log({ actorType: "public", ip: c.ip }, "setup.rejected", {}, { reason: "setup_token" });
      throw new U.HttpError(403, "Code d'installation requis ou incorrect.");
    }
    const email = U.clean(b.email, 254).toLowerCase(), name = U.clean(b.name, 120);
    if (!U.validEmail(email) || name.length < 2) throw new U.HttpError(400, "Nom et e-mail valides requis.");
    const pw = U.passwordProblem(b.password); if (pw) throw new U.HttpError(400, pw);
    const created = tx(db, () => {
      if (num(db.prepare("SELECT COUNT(*) c FROM users").get().c) > 0) throw new U.HttpError(409, "L'installation est déjà faite.");
      const r = db.prepare("INSERT INTO users(email,name,role,pw_hash,created_at) VALUES(?,?,?,?,?)").run(email, name, "owner", U.hashPassword(b.password), Date.now());
      return num(r.lastInsertRowid);
    });
    if (b.brand_name) settings.set("brand_name", U.clean(b.brand_name, 80));
    audit.log({ actorType: "user", actorId: created, label: email, ip: c.ip }, "user.created", { type: "user", id: created }, { role: "owner", via: "setup" });
    const u = auth.userById.get(created);
    const csrf = auth.createSession(c, u);
    c.json(201, { user: auth.pubUser(u), csrf });
  });
  router.get("/auth/login", (c) => app.sso.start(c, "oidc"));
  router.get("/auth/callback", (c) => app.sso.callback(c, "oidc"));
  router.get("/auth/google/login", (c) => app.sso.start(c, "google"));
  router.get("/auth/google/callback", (c) => app.sso.callback(c, "google"));
  router.get("/api/admin/sso/pending-link", (c) => c.json(200, { pending: app.sso.pendingLink(c) }));
  router.post("/api/admin/sso/link", (c) => {
    if (!auth.sameOrigin(c)) throw new U.HttpError(403, "Origine refusée.");
    c.json(200, app.sso.link(c));
  });

  router.post("/api/admin/me/password", (c) => {
    A(c, null); if (!c.user) throw new U.HttpError(403, "Réservé à la session web.");
    const { current, password } = c.body || {};
    if (!c.user.pw_hash || !U.verifyPassword(String(current || ""), c.user.pw_hash)) throw new U.HttpError(403, "Mot de passe actuel incorrect.");
    const pw = U.passwordProblem(password); if (pw) throw new U.HttpError(400, pw);
    db.prepare("UPDATE users SET pw_hash=? WHERE id=?").run(U.hashPassword(password), c.user.id);
    db.prepare("DELETE FROM sessions WHERE user_id=? AND id_hash<>?").run(c.user.id, c.session.id_hash);
    audit.log(auth.actor(c), "user.password_changed", { type: "user", id: c.user.id });
    c.json(200, { ok: true });
  });
  router.post("/api/admin/me/totp/start", (c) => {
    A(c, null); if (!c.user) throw new U.HttpError(403, "Réservé à la session web.");
    if (c.user.totp_enabled) throw new U.HttpError(409, "Déjà activé.");
    const secret = U.newTotpSecret();
    db.prepare("UPDATE users SET totp_secret=? WHERE id=?").run(U.encrypt(cfg.secret, secret), c.user.id);
    const issuer = encodeURIComponent(settings.get("brand_name") || cfg.appName);
    c.json(200, { secret, uri: `otpauth://totp/${issuer}:${encodeURIComponent(c.user.email)}?secret=${secret}&issuer=${issuer}&digits=6&period=30` });
  });
  router.post("/api/admin/me/totp/enable", (c) => {
    A(c, null); if (!c.user) throw new U.HttpError(403, "Réservé à la session web.");
    if (!c.user.totp_secret) throw new U.HttpError(400, "Lancez d'abord l'activation.");
    const tsec = U.tryDecrypt(cfg.secret, c.user.totp_secret);
    if (tsec === null) throw new U.HttpError(400, "Secret illisible, relancez l'activation de la double authentification.");
    const step = U.totpStep(tsec, (c.body || {}).code);
    if (step === null) throw new U.HttpError(400, "Code incorrect.");
    db.prepare("UPDATE users SET totp_last_step=? WHERE id=?").run(step, c.user.id); // le code d'activation ne resservira pas à la connexion
    const codes = auth.newRecoveryCodes(c.user.id);
    db.prepare("UPDATE users SET totp_enabled=1 WHERE id=?").run(c.user.id);
    audit.log(auth.actor(c), "user.totp_enabled", { type: "user", id: c.user.id });
    c.json(200, { ok: true, recovery_codes: codes });
  });
  router.post("/api/admin/me/totp/recovery", (c) => {
    A(c, null); if (!c.user) throw new U.HttpError(403, "Réservé à la session web.");
    if (!c.user.totp_enabled) throw new U.HttpError(409, "La double authentification n'est pas active.");
    if (!c.user.pw_hash || !U.verifyPassword(String((c.body || {}).password || ""), c.user.pw_hash)) throw new U.HttpError(403, "Mot de passe incorrect.");
    audit.log(auth.actor(c), "user.recovery_regenerated", { type: "user", id: c.user.id });
    c.json(200, { recovery_codes: auth.newRecoveryCodes(c.user.id) });
  });
  router.post("/api/admin/me/totp/disable", (c) => {
    A(c, null); if (!c.user) throw new U.HttpError(403, "Réservé à la session web.");
    if (!c.user.pw_hash || !U.verifyPassword(String((c.body || {}).password || ""), c.user.pw_hash)) throw new U.HttpError(403, "Mot de passe incorrect.");
    db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL, recovery=NULL, totp_last_step=NULL WHERE id=?").run(c.user.id);
    audit.log(auth.actor(c), "user.totp_disabled", { type: "user", id: c.user.id });
    c.json(200, { ok: true });
  });

  /* ---------- tableau de bord ---------- */
  router.get("/api/admin/dashboard", (c) => {
    A(c, "bookings:read");
    const tz = settings.get("tz"), now = Date.now();
    const p = U.localParts(now, tz);
    const dayStart = U.zonedToUtc(p.y, p.m, p.d, 0, 0, tz);
    const monthAgo = now - 30 * 864e5;
    const al = auth.allowedServices(c);
    c.json(200, {
      today: bookings.list({ from: dayStart, to: dayStart + 864e5, status: "confirmed" }, al),
      upcoming: bookings.list({ from: now, status: "confirmed", limit: 8 }, al),
      stats30: bookings.stats(monthAgo, now, al),
      statsNext30: bookings.stats(now, now + 30 * 864e5, al),
      outbox_pending: app.mail.pending(), tz,
    });
  });
  router.get("/api/admin/stats", (c) => { A(c, "bookings:read"); c.json(200, bookings.stats(+c.query.from || Date.now() - 30 * 864e5, +c.query.to || Date.now(), auth.allowedServices(c))); });

  /* ---------- rendez-vous ---------- */
  router.get("/api/admin/bookings", (c) => { A(c, "bookings:read"); const al = auth.allowedServices(c); c.json(200, { items: bookings.list(c.query, al) }, { "x-total-count": bookings.count(c.query, al) }); });
  router.get("/api/admin/bookings/export", (c) => {
    A(c, "bookings:read");
    if (!auth.wide(c)) throw new U.HttpError(403, "L'export des clients est réservé aux administrateurs et propriétaires.");
    const rows = bookings.list({ ...c.query, limit: 1000 }, auth.allowedServices(c));
    const head = ["ref", "statut", "debut", "fin", "service", "nom", "email", "telephone", "places", "notes"];
    const csv = [head.join(",")].concat(rows.map((b) => [b.ref, b.status, new Date(b.start).toISOString(), new Date(b.end).toISOString(), b.service.name, b.name, b.email, b.phone, b.seats, b.notes].map(U.csvCell).join(","))).join("\n");
    c.text(200, "\ufeff" + csv, "text/csv; charset=utf-8", { "content-disposition": 'attachment; filename="rendez-vous.csv"' });
  });
  const ownBooking = (c, id) => {
    const b = bookings.getById(+id);
    const allowed = auth.allowedServices(c);
    if (!b || (allowed && !allowed.includes(b.service.id))) throw new U.HttpError(404, "Rendez-vous introuvable.");
    return b;
  };
  router.get("/api/admin/bookings/:id", (c) => { A(c, "bookings:read"); c.json(200, ownBooking(c, c.params.id)); });
  router.post("/api/admin/bookings", (c) => {
    const ctx = A(c, "bookings:write"); const b = c.body || {};
    const allowed = auth.allowedServices(c);
    if (allowed && !allowed.includes(+b.serviceId)) throw new U.HttpError(404, "Service introuvable.");
    // champs autorisés seulement : le service vient de la base, jamais d'un objet du corps
    const input = { serviceId: b.serviceId, start: b.start, name: b.name, email: b.email, phone: b.phone, notes: b.notes, answers: b.answers, seats: b.seats, provider: b.provider, resourceId: b.resourceId, lang: b.lang, clientTz: b.clientTz, smsConsent: b.smsConsent };
    const r = bookings.create(ctx, input, { source: c.token ? "api" : "admin", force: !!b.force, notify: b.notify !== false, allowedServices: allowed });
    c.json(201, { booking: r.booking, manage_url: `${cfg.publicUrl}/booking/${r.token}` });
  });
  router.patch("/api/admin/bookings/:id", (c) => {
    const ctx = A(c, "bookings:write"); const b = ownBooking(c, c.params.id); const body = c.body || {};
    let v = b;
    if (body.start !== undefined && +body.start !== b.start) v = bookings.move(ctx, b.id, body.start, { force: !!body.force, notify: body.notify !== false });
    if (["name", "email", "phone", "notes"].some((k) => body[k] !== undefined)) v = bookings.update(ctx, b.id, body);
    if (body.status !== undefined && body.status !== v.status) v = bookings.setStatus(ctx, b.id, body.status);
    c.json(200, v);
  });
  router.post("/api/admin/bookings/:id/cancel", (c) => {
    const ctx = A(c, "bookings:write"); const b = ownBooking(c, c.params.id);
    c.json(200, bookings.cancel(ctx, b.id, (c.body || {}).reason || "", { notify: (c.body || {}).notify !== false }));
  });

  /* ---------- services ---------- */
  const parseTpl = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
  /** { fr: {subject, body}, en: {...} } -> JSON validé (jetons connus seulement) ou null. */
  function cleanTplMap(m) {
    if (m === null || m === "") return null;
    if (typeof m !== "object" || Array.isArray(m)) throw new U.HttpError(400, "err.tpl_invalid");
    const out = {};
    for (const [lang, v] of Object.entries(m)) {
      if (!I.supported(lang)) throw new U.HttpError(400, "err.tpl_lang");
      if (!v || typeof v !== "object") continue;
      const subject = E.normalizeField(v.subject || "", "subject"), body = E.normalizeField(v.body || "", "body");
      if (subject || body) out[lang] = { subject, body };
    }
    return Object.keys(out).length ? JSON.stringify(out) : null;
  }
  const svcRow = (s) => ({ ...s, client_choice: !!s.client_choice, active: !!s.active, require_phone: !!s.require_phone, require_all_resources: !!s.require_all_resources, questions: JSON.parse(s.questions || "[]"), reminder_hours: P.parseReminders(s.reminder_hours), reminder_tpl: parseTpl(s.reminder_tpl), resource_ids: db.prepare("SELECT resource_id FROM service_resources WHERE service_id=?").all(s.id).map((r) => r.resource_id) });
  function svcData(b, cur = {}) {
    const o = {};
    const set = (k, v) => { o[k] = v; };
    if (b.name !== undefined || !cur.id) { const n = U.clean(b.name, 100); if (n.length < 2) throw new U.HttpError(400, "Nom du service requis."); set("name", n); }
    if (b.description !== undefined) set("description", U.clean(b.description, 1000));
    if (b.duration_min !== undefined || !cur.id) set("duration_min", int(b.duration_min, 5, 720, "Durée"));
    if (b.buffer_before !== undefined) set("buffer_before", int(b.buffer_before, 0, 240, "Marge avant"));
    if (b.buffer_after !== undefined) set("buffer_after", int(b.buffer_after, 0, 240, "Marge après"));
    if (b.price_cents !== undefined) set("price_cents", int(b.price_cents, 0, 10000000, "Prix"));
    if (b.currency !== undefined) { if (!/^[A-Z]{3}$/.test(b.currency)) throw new U.HttpError(400, "Devise invalide."); set("currency", b.currency); }
    if (b.location !== undefined) { if (!LOCATIONS.includes(b.location)) throw new U.HttpError(400, "Lieu invalide."); set("location", b.location); }
    if (b.location_detail !== undefined) set("location_detail", U.clean(b.location_detail, 200));
    if (b.visio_mode !== undefined) { if (!VISIO.includes(b.visio_mode)) throw new U.HttpError(400, "Mode visio invalide."); set("visio_mode", b.visio_mode); }
    if (b.visio_url !== undefined) { if (b.visio_url && !/^https:\/\/[^\s"'<>]+$/.test(b.visio_url)) throw new U.HttpError(400, "Lien de visio : https requis."); set("visio_url", b.visio_url); }
    if (b.capacity !== undefined) set("capacity", int(b.capacity, 1, 500, "Capacité"));
    if (b.max_seats !== undefined) set("max_seats", int(b.max_seats, 1, 500, "Places max par réservation"));
    const cap = o.capacity ?? cur.capacity ?? 1, ms = o.max_seats ?? cur.max_seats ?? 1;
    if (ms > cap) throw new U.HttpError(400, "Places max par réservation : ne peut pas dépasser la capacité du créneau.");
    if (b.require_all_resources !== undefined) set("require_all_resources", b.require_all_resources ? 1 : 0);
    if (b.client_choice !== undefined) set("client_choice", b.client_choice ? 1 : 0);
    // le choix du prestataire n'a pas de sens quand toutes les ressources sont exigées en même temps
    if ((o.client_choice ?? cur.client_choice) && (o.require_all_resources ?? cur.require_all_resources)) throw new U.HttpError(400, "Le choix du prestataire par le client est incompatible avec « Exiger toutes les ressources en même temps ». Décochez l'une des deux options.");
    if (b.min_notice_min !== undefined) set("min_notice_min", int(b.min_notice_min, 0, 43200, "Délai minimal"));
    if (b.max_days_ahead !== undefined) set("max_days_ahead", int(b.max_days_ahead, 1, 730, "Horizon"));
    if (b.step_min !== undefined) set("step_min", int(b.step_min, 0, 720, "Pas"));
    if (b.slot_step !== undefined) set("slot_step", slotStep(b.slot_step));
    if (b.active !== undefined) set("active", b.active ? 1 : 0);
    if (b.position !== undefined) set("position", int(b.position, 0, 10000, "Position"));
    if (b.require_phone !== undefined) set("require_phone", b.require_phone ? 1 : 0);
    if (b.color !== undefined) { if (!/^#[0-9a-fA-F]{6}$/.test(b.color)) throw new U.HttpError(400, "Couleur invalide."); set("color", b.color); }
    if (b.payment_url !== undefined) { const u = typeof b.payment_url === "string" ? b.payment_url.trim() : b.payment_url; if (u !== "" && !app.payment.validUrl(u)) throw new U.HttpError(400, "err.pay_url_https"); set("payment_url", u); }
    if (b.payment_note !== undefined) set("payment_note", U.clean(b.payment_note, 1000));
    if (b.deposit_cents !== undefined) set("deposit_cents", int(b.deposit_cents, 0, 10000000, "Acompte"));
    { const price = o.price_cents ?? cur.price_cents ?? 0, dep = o.deposit_cents ?? cur.deposit_cents ?? 0; if (price > 0 && dep > price) throw new U.HttpError(400, "err.pay_deposit_gt_price"); }
    Object.assign(o, P.validateServicePolicies(b));
    if (b.reminder_tpl !== undefined) o.reminder_tpl = cleanTplMap(b.reminder_tpl);
    if (b.questions !== undefined) {
      if (!Array.isArray(b.questions) || b.questions.length > 10) throw new U.HttpError(400, "10 questions au plus.");
      set("questions", JSON.stringify(b.questions.map((q, i) => {
        const type = ["text", "textarea", "select"].includes(q.type) ? q.type : "text";
        const label = U.clean(q.label, 150); if (!label) throw new U.HttpError(400, "Libellé de question requis.");
        return { id: /^[a-z0-9_]{1,30}$/.test(q.id || "") ? q.id : "q" + (i + 1), label, type, required: !!q.required, ...(type === "select" ? { options: (q.options || []).map((x) => U.clean(String(x), 80)).filter(Boolean).slice(0, 20) } : {}) };
      })));
    }
    return o;
  }
  function setServiceResources(id, ids) {
    if (ids === undefined) return;
    if (!Array.isArray(ids)) throw new U.HttpError(400, "resource_ids : tableau attendu.");
    db.prepare("DELETE FROM service_resources WHERE service_id=?").run(id);
    for (const r of ids) if (db.prepare("SELECT 1 FROM resources WHERE id=?").get(+r)) db.prepare("INSERT OR IGNORE INTO service_resources VALUES(?,?)").run(id, +r);
  }
  function uniqueSlug(name) {
    let base = slugify(name), s = base, i = 2;
    while (db.prepare("SELECT 1 FROM services WHERE slug=?").get(s)) s = `${base}-${i++}`;
    return s;
  }
  function insertService(d, resourceIds) {
    const data = { slug: uniqueSlug(d.name), position: num(db.prepare("SELECT COALESCE(MAX(position),0)+1 p FROM services").get().p), ...d };
    const keys = Object.keys(data);
    const r = db.prepare(`INSERT INTO services(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`).run(...keys.map((k) => data[k]));
    const id = num(r.lastInsertRowid);
    setServiceResources(id, resourceIds);
    return id;
  }
  router.get("/api/admin/services", (c) => { A(c, "config:read", { scoped: true }); const al = auth.allowedServices(c); c.json(200, { items: db.prepare("SELECT * FROM services ORDER BY position,id").all().filter((s) => !al || al.includes(s.id)).map(svcRow) }); });
  router.post("/api/admin/services", (c) => {
    const ctx = A(c, "config:write");
    const id = tx(db, () => insertService(svcData(c.body || {}), (c.body || {}).resource_ids));
    audit.log(ctx, "service.created", { type: "service", id }, { name: c.body.name });
    c.json(201, svcRow(db.prepare("SELECT * FROM services WHERE id=?").get(id)));
  });
  router.patch("/api/admin/services/:id", (c) => {
    const ctx = A(c, "config:write");
    const cur = db.prepare("SELECT * FROM services WHERE id=?").get(+c.params.id);
    if (!cur) throw new U.HttpError(404, "Service introuvable.");
    const d = svcData(c.body || {}, cur), keys = Object.keys(d);
    tx(db, () => {
      if (keys.length) db.prepare(`UPDATE services SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`).run(...keys.map((k) => d[k]), cur.id);
      setServiceResources(cur.id, (c.body || {}).resource_ids);
    });
    audit.log(ctx, "service.updated", { type: "service", id: cur.id }, { fields: keys });
    c.json(200, svcRow(db.prepare("SELECT * FROM services WHERE id=?").get(cur.id)));
  });
  router.delete("/api/admin/services/:id", (c) => {
    const ctx = A(c, "config:write");
    const cur = db.prepare("SELECT * FROM services WHERE id=?").get(+c.params.id);
    if (!cur) throw new U.HttpError(404, "Service introuvable.");
    if (num(db.prepare("SELECT COUNT(*) c FROM bookings WHERE service_id=?").get(cur.id).c) > 0) {
      db.prepare("UPDATE services SET active=0 WHERE id=?").run(cur.id);
      audit.log(ctx, "service.archived", { type: "service", id: cur.id });
      return c.json(200, { archived: true });
    }
    db.prepare("DELETE FROM services WHERE id=?").run(cur.id);
    audit.log(ctx, "service.deleted", { type: "service", id: cur.id }, { name: cur.name });
    c.json(200, { deleted: true });
  });

  /* ---------- ressources, horaires, exceptions ---------- */
  const resRow = ({ photo, ...r }) => ({ ...r, active: !!r.active, has_photo: !!r.photo_hash, photo_url: app.provider.photoUrl(r), availability: db.prepare("SELECT weekday,start_min,end_min FROM availability WHERE resource_id=? ORDER BY weekday,start_min").all(r.id).map((a) => ({ weekday: a.weekday, start: toHm(a.start_min), end: toHm(a.end_min) })) });
  router.get("/api/admin/resources", (c) => {
    A(c, "config:read", { scoped: true }); const al = auth.allowedServices(c);
    let rows = db.prepare("SELECT * FROM resources ORDER BY position,id").all();
    if (al) { const ids = new Set(); for (const sid of al) { const sv = db.prepare("SELECT * FROM services WHERE id=?").get(sid); if (sv) for (const r of app.slots.resourcesFor(sv)) ids.add(r.id); } rows = rows.filter((r) => ids.has(r.id)); }
    c.json(200, { items: rows.map(resRow) });
  });
  const resData = (b, creating) => {
    const o = {};
    if (b.name !== undefined || creating) { const n = U.clean(b.name, 80); if (n.length < 1) throw new U.HttpError(400, "Nom requis."); o.name = n; }
    if (b.kind !== undefined) { if (!["person", "room", "equipment"].includes(b.kind)) throw new U.HttpError(400, "Type invalide."); o.kind = b.kind; }
    if (b.color !== undefined) { if (!/^#[0-9a-fA-F]{6}$/.test(b.color)) throw new U.HttpError(400, "Couleur invalide."); o.color = b.color; }
    if (b.description !== undefined) { if (typeof b.description !== "string" || U.clean(b.description, 10000).length > 280) throw new U.HttpError(400, "Description : 280 caractères au plus."); o.description = U.clean(b.description, 280); }
    if (b.active !== undefined) o.active = b.active ? 1 : 0;
    if (b.position !== undefined) o.position = int(b.position, 0, 10000, "Position");
    if (b.priority !== undefined) o.priority = int(b.priority, 0, 10000, "Priorité");
    return o;
  };
  const setAvail = (id, list) => {
    if (!Array.isArray(list) || list.length > 100) throw new U.HttpError(400, "Horaires invalides.");
    tx(db, () => {
      db.prepare("DELETE FROM availability WHERE resource_id=?").run(id);
      for (const a of list) {
        const wd = int(a.weekday, 0, 6, "Jour"), s = hm(a.start), e = hm(a.end);
        if (e <= s || e > 1440) throw new U.HttpError(400, "Plage horaire invalide.");
        db.prepare("INSERT INTO availability(resource_id,weekday,start_min,end_min) VALUES(?,?,?,?)").run(id, wd, s, e);
      }
    });
  };
  router.post("/api/admin/resources", (c) => {
    const ctx = A(c, "config:write"); const d = resData(c.body || {}, true);
    const r = db.prepare("INSERT INTO resources(name,kind,color,active,position,priority,description) VALUES(?,?,?,?,?,?,?)").run(d.name, d.kind || "person", d.color || "#2f6b4f", d.active ?? 1, d.position ?? num(db.prepare("SELECT COALESCE(MAX(position),0)+1 p FROM resources").get().p), d.priority ?? 0, d.description || "");
    const id = num(r.lastInsertRowid);
    if (c.body.availability) setAvail(id, c.body.availability);
    audit.log(ctx, "resource.created", { type: "resource", id }, { name: d.name });
    c.json(201, resRow(db.prepare("SELECT * FROM resources WHERE id=?").get(id)));
  });
  router.patch("/api/admin/resources/:id", (c) => {
    const ctx = A(c, "config:write");
    const cur = db.prepare("SELECT * FROM resources WHERE id=?").get(+c.params.id); if (!cur) throw new U.HttpError(404, "Ressource introuvable.");
    const d = resData(c.body || {}, false), keys = Object.keys(d);
    if (keys.length) db.prepare(`UPDATE resources SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`).run(...keys.map((k) => d[k]), cur.id);
    if (c.body.availability !== undefined) setAvail(cur.id, c.body.availability);
    audit.log(ctx, "resource.updated", { type: "resource", id: cur.id }, { fields: keys.concat(c.body.availability !== undefined ? ["availability"] : []) });
    c.json(200, resRow(db.prepare("SELECT * FROM resources WHERE id=?").get(cur.id)));
  });
  router.delete("/api/admin/resources/:id", (c) => {
    const ctx = A(c, "config:write");
    const cur = db.prepare("SELECT * FROM resources WHERE id=?").get(+c.params.id); if (!cur) throw new U.HttpError(404, "Ressource introuvable.");
    if (num(db.prepare("SELECT COUNT(*) c FROM resources WHERE active=1").get().c) <= 1 && cur.active) throw new U.HttpError(409, "Gardez au moins une ressource active.");
    if (num(db.prepare("SELECT COUNT(*) c FROM bookings b WHERE (b.resource_id=? OR EXISTS(SELECT 1 FROM booking_resources br WHERE br.booking_id=b.id AND br.resource_id=?)) AND b.status IN ('confirmed','pending_payment') AND b.start_ts>?").get(cur.id, cur.id, Date.now()).c)) throw new U.HttpError(409, "Des rendez-vous à venir utilisent cette ressource.");
    db.prepare("DELETE FROM resources WHERE id=?").run(cur.id);
    audit.log(ctx, "resource.deleted", { type: "resource", id: cur.id }, { name: cur.name });
    c.json(200, { deleted: true });
  });
  /* ---------- liste d'attente ---------- */
  const wlOwn = (c, id) => {
    const w = db.prepare("SELECT * FROM waitlist WHERE id=?").get(+id), allowed = auth.allowedServices(c);
    if (!w || (allowed && !allowed.includes(w.service_id))) throw new U.HttpError(404, "Entrée introuvable.");
    return w;
  };
  router.get("/api/admin/waitlist", (c) => {
    A(c, "bookings:read");
    c.json(200, { ...app.waitlist.list(c.query, auth.allowedServices(c)), mode: settings.get("waitlist_mode"), hold_hours: settings.get("waitlist_hold_hours"), enabled: settings.get("waitlist_enabled") });
  });
  router.delete("/api/admin/waitlist/:id", (c) => { const ctx = A(c, "bookings:write"); const w = wlOwn(c, c.params.id); c.json(200, app.waitlist.remove(ctx, w.id)); });
  router.post("/api/admin/waitlist/:id/notify", (c) => { const ctx = A(c, "bookings:write"); const w = wlOwn(c, c.params.id); c.json(200, { entry: app.waitlist.notify(ctx, w.id, { start: (c.body || {}).start }) }); });
  router.post("/api/admin/waitlist/sweep", (c) => { A(c, "bookings:write"); if (!auth.wide(c)) throw new U.HttpError(403, "Permission insuffisante."); c.json(200, app.waitlist.sweep()); });

  /** Prévient par courriel (sans rien annuler) les clients dont le rendez-vous tombe sur une fermeture. */
  function notifyClosure(conflicts, fallbackLabel = "") {
    let n = 0;
    for (const x of conflicts) { const v = bookings.getById(x.id); if (v) { app.mail.bookingClosureNotice(v, x.closure || fallbackLabel); n++; } }
    return n;
  }

  /* ---------- fermetures : jours fériés et fermetures annuelles ---------- */
  const closuresView = (year, preview) => {
    const country = preview !== undefined && Hol.validCountry(preview) || preview === "" ? preview : settings.get("holiday_country"), reopened = new Set(settings.get("holiday_reopened"));
    return {
      country, countries: Hol.countries(), year,
      holidays: country ? Hol.holidaysOnYear(country, year).map((h) => ({ ...h, closed: !reopened.has(h.id) })) : [],
      reopened: [...reopened], annual: app.closures.listAnnual(),
    };
  };
  const yearOf = (c) => { const y = parseInt(c.query.year); return y >= 1970 && y <= 2200 ? y : U.localParts(Date.now(), settings.get("tz")).y; };
  const closureResult = (c, ctx, before, notify, extra = {}) => {
    const conflicts = app.closures.newConflicts(before, app.closures.snapshot());
    const notified = notify === true ? notifyClosure(conflicts) : 0;
    return { ...closuresView(yearOf(c)), conflicts, conflict_count: conflicts.length, notified, ...extra };
  };
  router.get("/api/admin/closures", (c) => { A(c, "config:read"); c.json(200, closuresView(yearOf(c), c.query.country)); });
  router.put("/api/admin/closures/holidays", (c) => {
    const ctx = A(c, "config:write"); const b = c.body || {};
    const before = app.closures.snapshot();
    const country = b.country === undefined ? before.country : b.country;
    const reopened = b.reopened === undefined ? [...before.reopened] : b.reopened;
    tx(db, () => { settings.set("holiday_country", country); settings.set("holiday_reopened", reopened); });
    const out = closureResult(c, ctx, before, b.notify);
    audit.log(ctx, "closures.holidays", { type: "settings" }, { country, reopened: reopened.length, conflicts: out.conflict_count, notified: out.notified });
    c.json(200, out);
  });
  router.post("/api/admin/closures/annual", (c) => {
    const ctx = A(c, "config:write"); const b = c.body || {};
    const d = app.closures.validAnnual(b), before = app.closures.snapshot();
    if (app.closures.listAnnual().length >= 50) throw new U.HttpError(409, "50 fermetures annuelles au plus.");
    const r = db.prepare("INSERT INTO annual_closures(label,start_month,start_day,end_month,end_day,active,created_at) VALUES(?,?,?,?,?,?,?)").run(d.label, d.start_month, d.start_day, d.end_month, d.end_day, b.active === false ? 0 : 1, Date.now());
    const out = closureResult(c, ctx, before, b.notify, { id: num(r.lastInsertRowid) });
    audit.log(ctx, "closures.annual_created", { type: "closure", id: num(r.lastInsertRowid) }, { ...d, conflicts: out.conflict_count, notified: out.notified });
    c.json(201, out);
  });
  router.patch("/api/admin/closures/annual/:id", (c) => {
    const ctx = A(c, "config:write"); const b = c.body || {};
    const cur = db.prepare("SELECT * FROM annual_closures WHERE id=?").get(+c.params.id); if (!cur) throw new U.HttpError(404, "Fermeture introuvable.");
    const before = app.closures.snapshot();
    const d = app.closures.validAnnual({ ...cur, ...b });
    const active = b.active === undefined ? cur.active : b.active ? 1 : 0;
    db.prepare("UPDATE annual_closures SET label=?,start_month=?,start_day=?,end_month=?,end_day=?,active=? WHERE id=?").run(d.label, d.start_month, d.start_day, d.end_month, d.end_day, active, cur.id);
    const out = closureResult(c, ctx, before, b.notify);
    audit.log(ctx, "closures.annual_updated", { type: "closure", id: cur.id }, { ...d, active: !!active, conflicts: out.conflict_count, notified: out.notified });
    c.json(200, out);
  });
  router.delete("/api/admin/closures/annual/:id", (c) => {
    const ctx = A(c, "config:write");
    const cur = db.prepare("SELECT * FROM annual_closures WHERE id=?").get(+c.params.id); if (!cur) throw new U.HttpError(404, "Fermeture introuvable.");
    db.prepare("DELETE FROM annual_closures WHERE id=?").run(cur.id);
    audit.log(ctx, "closures.annual_deleted", { type: "closure", id: cur.id }, { label: cur.label });
    c.json(200, { deleted: true });
  });
  router.get("/api/admin/exceptions", (c) => { A(c, "config:read"); c.json(200, { items: db.prepare("SELECT * FROM exceptions WHERE end_ts > ? ORDER BY start_ts").all(Date.now() - 864e5) }); });
  router.post("/api/admin/exceptions", (c) => {
    const ctx = A(c, "bookings:write"); const b = c.body || {};
    // un jeton limité à des services ne bloque jamais l'agenda ; une indisponibilité globale (sans agenda) est réservée aux administrateurs et propriétaires
    if (c.token ? c.token.serviceIds : !b.resource_id && !auth.wide(c)) throw new U.HttpError(403, "Permission insuffisante.");
    const s = Math.floor(+b.start), e = Math.floor(+b.end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) throw new U.HttpError(400, "Période invalide.");
    const rid = b.resource_id ? +b.resource_id : null;
    if (rid !== null && (!Number.isInteger(rid) || !db.prepare("SELECT 1 FROM resources WHERE id=?").get(rid))) throw new U.HttpError(400, "Agenda introuvable.");
    const r = db.prepare("INSERT INTO exceptions(resource_id,start_ts,end_ts,reason) VALUES(?,?,?,?)").run(rid, s, e, U.clean(b.reason || "", 200));
    const conflicts = app.closures.conflictsForRange(s, e, rid);
    const notified = b.notify === true ? notifyClosure(conflicts, U.clean(b.reason || "", 200)) : 0;
    audit.log(ctx, "exception.created", { type: "exception", id: num(r.lastInsertRowid) }, { start: s, end: e, resource: rid, conflicts: conflicts.length, notified });
    c.json(201, { id: num(r.lastInsertRowid), conflict_count: conflicts.length, conflicts, notified });
  });
  router.delete("/api/admin/exceptions/:id", (c) => {
    const ctx = A(c, "bookings:write");
    const ex = db.prepare("SELECT resource_id FROM exceptions WHERE id=?").get(+c.params.id);
    if (c.token ? c.token.serviceIds : ex && ex.resource_id == null && !auth.wide(c)) throw new U.HttpError(403, "Permission insuffisante.");
    db.prepare("DELETE FROM exceptions WHERE id=?").run(+c.params.id);
    audit.log(ctx, "exception.deleted", { type: "exception", id: c.params.id });
    c.json(200, { deleted: true });
  });
  router.get("/api/admin/slots", (c) => {
    A(c, "bookings:read");
    const al = auth.allowedServices(c);
    const s = db.prepare("SELECT * FROM services WHERE id=?").get(+c.query.serviceId); if (!s || (al && !al.includes(s.id))) throw new U.HttpError(404, "Service introuvable.");
    const list = app.slots.getSlots(s, c.query.from || U.dateStr(U.localParts(Date.now(), settings.get("tz"))), +c.query.days || 7, { ignoreNotice: c.query.ignoreNotice === "1" });
    c.json(200, { slots: list });
  });

  /* ---------- À propos / mise à jour (session web, propriétaire ou administrateur ; jamais par jeton) ---------- */
  const updAdmin = (c) => {
    const ctx = A(c, "users:manage"); // "users:manage" est réservé à la session web : un jeton d'API reçoit 403
    if (!c.user || !["owner", "admin"].includes(c.user.role)) throw new U.HttpError(403, "Permission insuffisante.");
    return ctx;
  };
  router.get("/api/admin/update", (c) => {
    updAdmin(c);
    if (app.update.enabled()) app.update.check().catch(() => {}); // rafraîchit en arrière-plan si le cache a expiré
    c.json(200, app.update.view(c.user));
  });
  router.post("/api/admin/update/check", async (c) => {
    const ctx = updAdmin(c);
    if (!app.update.enabled()) throw new U.HttpError(409, "La vérification de version est désactivée.");
    if (!limiter.hit("updcheck:" + c.user.id, 6, 600000)) throw new U.HttpError(429, "Trop de vérifications, réessayez dans quelques minutes.");
    await app.update.check({ force: true });
    audit.log(ctx, "system.update_check", { type: "system" });
    c.json(200, app.update.view(c.user));
  });
  router.post("/api/admin/update/apply", async (c) => {
    const ctx = updAdmin(c);
    if (c.user.role !== "owner") throw new U.HttpError(403, "Réservé au propriétaire.");
    if (!limiter.hit("updapply:" + c.user.id, 5, 600000)) throw new U.HttpError(429, "Trop de tentatives.");
    try { await app.update.request(ctx, c.user); } catch (e) { throw e.status ? new U.HttpError(e.status, e.message) : e; }
    c.json(202, app.update.view(c.user));
  });

  /* ---------- réglages et modèles ---------- */
  const envInfo = () => ({ public_url: cfg.publicUrl, smtp: (app.mail.smtpConfig() || {}).source || null, sso: app.sso.publicProviders().map((p) => p.id), mcp: cfg.mcp, webhooks: cfg.webhooks, unreadable_secrets: (() => { try { return app.secrets.unreadable(); } catch { return ["configuration"]; } })(), siem: !!cfg.siem, audit_stdout: cfg.auditStdout, backup_auto: cfg.backupAuto, backup_encrypted: !!cfg.backupKey, retention: { audit_days: cfg.auditRetentionDays, ip_days: cfg.ipRetentionDays } });
  router.get("/api/admin/settings", (c) => {
    A(c, "config:read");
    const s = settings.all(); const feed = s.ical_token ? `${cfg.publicUrl}/ical/${s.ical_token}.ics` : null; delete s.ical_token;
    c.json(200, { settings: s, logo_upload: app.brand.meta(), ical_url: c.user && ["owner", "admin"].includes(c.user.role) ? feed : null, env: envInfo() });
  });
  router.put("/api/admin/settings", (c) => {
    const ctx = A(c, "config:write");
    const b = c.body || {}; const confirm = b.confirm === true; const keys = Object.keys(b).filter((k) => k !== "confirm");
    for (const k of keys) { if (k === "ical_token") throw new U.HttpError(400, "Réglage inconnu."); if (INTEGRATION_KEYS.includes(k)) throw new U.HttpError(400, "err.integ_use_route"); }
    if (keys.includes("busy_allow_private") && c.token) throw new U.HttpError(403, "Réservé à la session web.");
    // changement de fuseau avec des rendez-vous futurs : leurs heures affichées changent, confirmation explicite requise (n10)
    const tzFrom = settings.get("tz"); let tzCount = 0;
    if (keys.includes("tz") && VALIDATE.tz(b.tz) && b.tz !== tzFrom) {
      tzCount = num(db.prepare("SELECT COUNT(*) c FROM bookings WHERE status IN ('confirmed','pending_payment') AND start_ts > ?").get(Date.now()).c);
      if (tzCount > 0 && !confirm) throw new U.HttpError(409, "err.tz_change_confirm", { count: tzCount, code: "tz_change_confirm", from: tzFrom, to: b.tz }, { count: tzCount });
    }
    const smsBefore = settings.get("sms_enabled");
    tx(db, () => { for (const k of keys) settings.set(k, b[k]); });
    audit.log(ctx, "settings.updated", { type: "settings" }, { keys });
    if (tzCount > 0 && settings.get("tz") !== tzFrom) audit.log(ctx, "settings.tz_changed", { type: "settings" }, { from: tzFrom, to: settings.get("tz"), future_bookings: tzCount });
    if (keys.includes("sms_enabled") && settings.get("sms_enabled") !== smsBefore) audit.log(ctx, "sms.enabled", { type: "settings" }, { enabled: settings.get("sms_enabled") });
    c.json(200, { settings: settings.all() });
  });
  router.post("/api/admin/settings/ical", (c) => {
    const ctx = A(c, "config:write"); if (c.token) throw new U.HttpError(403, "Réservé à la session web.");
    settings.set("ical_token", U.rand(24));
    audit.log(ctx, "settings.ical_regenerated", { type: "settings" });
    c.json(200, { ical_url: `${cfg.publicUrl}/ical/${settings.get("ical_token")}.ics` });
  });
  /* ---------- intégrations : MCP, webhooks sortants, SIEM (n13) ---------- */
  router.get("/api/admin/integrations", (c) => { A(c, "config:write"); c.json(200, app.integrations.view()); });
  router.put("/api/admin/integrations", (c) => {
    const ctx = A(c, "config:write"); if (c.token) throw new U.HttpError(403, "Réservé à la session web.");
    const changed = tx(db, () => app.integrations.save(c.body));
    audit.log(ctx, "integrations.updated", { type: "settings" }, { changed });
    c.json(200, app.integrations.view());
  });
  router.get("/api/admin/templates", (c) => { A(c, "config:read"); c.json(200, { items: TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, services: t.services.map((s) => s.name) })) }); });
  router.post("/api/admin/templates/:id/apply", (c) => {
    const ctx = A(c, "config:write");
    const t = TEMPLATES.find((x) => x.id === c.params.id); if (!t) throw new U.HttpError(404, "Modèle introuvable.");
    const key = (n) => String(n).trim().toLowerCase();
    const haveSvc = new Set(db.prepare("SELECT name FROM services").all().map((x) => key(x.name)));
    const haveRes = new Map(db.prepare("SELECT id,name FROM resources").all().map((x) => [key(x.name), x.id]));
    const newSvc = t.services.filter((s) => !haveSvc.has(key(s.name))), skipped = t.services.filter((s) => haveSvc.has(key(s.name))).map((s) => s.name);
    const newRes = (t.resources || []).filter((r) => !haveRes.has(key(r.name)));
    // instance non vide : on liste ce qui sera créé et on exige confirm:true (n12)
    const nonEmpty = haveSvc.size > 0 || haveRes.size > 0;
    if (nonEmpty && (c.body || {}).confirm !== true) {
      const details = [...newRes.map((r) => ({ type: "resource", name: r.name })), ...newSvc.map((s) => ({ type: "service", name: s.name })), { type: "vocab", name: Object.values(t.vocab).join(" / ") }];
      const items = details.map((d) => ({ resource: "Ressource : ", service: "Service : ", vocab: "Vocabulaire remplacé : " }[d.type] + d.name));
      throw new U.HttpError(409, "err.template_confirm", { code: "template_confirm", items, details, skipped });
    }
    const created = tx(db, () => {
      let resIds = [];
      for (const r of t.resources || []) {
        const ex = haveRes.get(key(r.name));
        if (ex) { resIds.push(ex); continue; }
        const rr = db.prepare("INSERT INTO resources(name,kind,position) VALUES(?,?,?)").run(r.name, r.kind || "room", 0);
        resIds.push(num(rr.lastInsertRowid));
      }
      if (!resIds.length) {
        const ex = db.prepare("SELECT id FROM resources WHERE active=1 ORDER BY position,id").all();
        if (ex.length) resIds = ex.map((x) => x.id);
        else resIds = [num(db.prepare("INSERT INTO resources(name,kind) VALUES('Agenda principal','person')").run().lastInsertRowid)];
      }
      for (const rid of resIds) {
        if (db.prepare("SELECT COUNT(*) c FROM availability WHERE resource_id=?").get(rid).c > 0) continue; // horaires déjà saisis : jamais de doublon
        for (const h of t.hours) for (const d of h.days) db.prepare("INSERT INTO availability(resource_id,weekday,start_min,end_min) VALUES(?,?,?,?)").run(rid, d, hm(h.start), hm(h.end));
      }
      const ids = [];
      for (const s of newSvc) {
        const d = svcData({ questions: [], ...s });
        ids.push(insertService(d, (t.resources || []).length ? resIds : []));
      }
      for (const [k, v] of Object.entries({ vocab: t.vocab })) settings.set(k, v);
      return ids;
    });
    audit.log(ctx, "template.applied", { type: "template", id: t.id }, { services: created.length, skipped: skipped.length, confirmed: nonEmpty });
    c.json(200, { created: created.length, skipped });
  });

  /* ---------- utilisateurs ---------- */
  const isOwner = (c) => c.user && c.user.role === "owner";
  router.get("/api/admin/users", (c) => { A(c, "users:manage"); c.json(200, { items: db.prepare("SELECT * FROM users ORDER BY id").all().map(auth.pubUser) }); });
  router.post("/api/admin/users", (c) => {
    const ctx = A(c, "users:manage"); const b = c.body || {};
    const email = U.clean(b.email, 254).toLowerCase(), name = U.clean(b.name, 120), role = b.role || "staff";
    if (!U.validEmail(email) || name.length < 2) throw new U.HttpError(400, "Nom et e-mail valides requis.");
    if (!["owner", "admin", "staff"].includes(role)) throw new U.HttpError(400, "Rôle invalide.");
    if (role === "owner" && !isOwner(c)) throw new U.HttpError(403, "Seul un propriétaire peut créer un propriétaire.");
    // Sans mot de passe, le compte est une invitation : la personne se connecte par un fournisseur qui confirme son adresse.
    const invite = !b.password;
    if (invite) { if (!app.sso.publicProviders().length) throw new U.HttpError(400, "Aucun mode de connexion externe n'est activé (page Accès) : saisissez un mot de passe initial."); }
    else { const pw = U.passwordProblem(b.password); if (pw) throw new U.HttpError(400, pw); }
    if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email)) throw new U.HttpError(409, "Cette adresse existe déjà.");
    const r = db.prepare("INSERT INTO users(email,name,role,pw_hash,manual_role,created_at) VALUES(?,?,?,?,?,?)").run(email, name, role, invite ? null : U.hashPassword(b.password), invite ? 1 : 0, Date.now());
    audit.log(ctx, invite ? "user.invited" : "user.created", { type: "user", id: num(r.lastInsertRowid) }, { role });
    c.json(201, auth.pubUser(auth.userById.get(num(r.lastInsertRowid))));
  });
  router.patch("/api/admin/users/:id", (c) => {
    const ctx = A(c, "users:manage"); const b = c.body || {};
    const u = auth.userById.get(+c.params.id); if (!u) throw new U.HttpError(404, "Utilisateur introuvable.");
    if (u.role === "owner" && !isOwner(c)) throw new U.HttpError(403, "Seul un propriétaire peut modifier un propriétaire.");
    const f = {};
    if (b.name !== undefined) f.name = U.clean(b.name, 120);
    if (b.role !== undefined) {
      if (!["owner", "admin", "staff"].includes(b.role)) throw new U.HttpError(400, "Rôle invalide.");
      if ((b.role === "owner") && !isOwner(c)) throw new U.HttpError(403, "Seul un propriétaire peut nommer un propriétaire.");
      f.role = b.role; f.manual_role = 1; // le rôle est désormais géré dans Équipe, plus par les groupes du fournisseur
    }
    if (b.active !== undefined) f.active = b.active ? 1 : 0;
    const owners = num(db.prepare("SELECT COUNT(*) c FROM users WHERE role='owner' AND active=1").get().c);
    if (u.role === "owner" && owners <= 1 && ((f.role && f.role !== "owner") || f.active === 0)) throw new U.HttpError(409, "Il doit rester au moins un propriétaire actif.");
    if (b.password) { const pw = U.passwordProblem(b.password); if (pw) throw new U.HttpError(400, pw); f.pw_hash = U.hashPassword(b.password); }
    if (b.reset_totp) { f.totp_enabled = 0; f.totp_secret = null; f.recovery = null; f.totp_last_step = null; }
    const keys = Object.keys(f);
    if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`).run(...keys.map((k) => f[k]), u.id);
    if (f.active === 0 || f.pw_hash || f.role) db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
    audit.log(ctx, "user.updated", { type: "user", id: u.id }, { fields: keys.filter((k) => k !== "pw_hash" && k !== "manual_role").concat(f.pw_hash ? ["password"] : []) });
    c.json(200, auth.pubUser(auth.userById.get(u.id)));
  });
  router.delete("/api/admin/users/:id", (c) => {
    const ctx = A(c, "users:manage");
    const u = auth.userById.get(+c.params.id); if (!u) throw new U.HttpError(404, "Utilisateur introuvable.");
    if (c.user && u.id === c.user.id) throw new U.HttpError(409, "Vous ne pouvez pas supprimer votre propre compte.");
    if (u.role === "owner" && !isOwner(c)) throw new U.HttpError(403, "Seul un propriétaire peut supprimer un propriétaire.");
    if (u.role === "owner" && num(db.prepare("SELECT COUNT(*) c FROM users WHERE role='owner' AND active=1").get().c) <= 1) throw new U.HttpError(409, "Il doit rester au moins un propriétaire actif.");
    db.prepare("DELETE FROM users WHERE id=?").run(u.id);
    audit.log(ctx, "user.deleted", { type: "user", id: u.id }, { email: u.email });
    c.json(200, { deleted: true });
  });

  /* ---------- jetons d'API ---------- */
  router.get("/api/admin/tokens", (c) => {
    A(c, "tokens:manage");
    c.json(200, { items: db.prepare("SELECT id,name,prefix,scopes,service_ids,expires_at,last_used,created_at,revoked FROM api_tokens ORDER BY id DESC").all().map((t) => ({ ...t, scopes: t.scopes.split(","), service_ids: t.service_ids ? JSON.parse(t.service_ids) : null, revoked: !!t.revoked })) });
  });
  router.post("/api/admin/tokens", (c) => {
    const ctx = A(c, "tokens:manage"); const b = c.body || {};
    const name = U.clean(b.name, 80); if (name.length < 2) throw new U.HttpError(400, "Nom requis.");
    const scopes = [].concat(b.scopes || []).filter((s) => SCOPES.includes(s)); if (!scopes.length) throw new U.HttpError(400, "Au moins une portée (read, write, admin).");
    if (scopes.includes("admin") && !["owner", "admin"].includes(c.user.role)) throw new U.HttpError(403, "Portée admin réservée aux administrateurs.");
    let sids = null;
    if (Array.isArray(b.service_ids) && b.service_ids.length) { sids = b.service_ids.map(Number).filter((n) => db.prepare("SELECT 1 FROM services WHERE id=?").get(n)); if (!sids.length) throw new U.HttpError(400, "Services inconnus."); }
    if (sids && scopes.includes("admin")) throw new U.HttpError(400, "Un jeton limité à des services ne peut pas porter la portée admin.");
    const days = b.expires_days ? int(b.expires_days, 1, 3650, "Expiration") : null;
    const tok = "rdv_" + U.rand(32);
    const r = db.prepare("INSERT INTO api_tokens(name,prefix,hash,scopes,service_ids,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)").run(name, tok.slice(0, 8), U.sha256(tok), scopes.join(","), sids ? JSON.stringify(sids) : null, days ? Date.now() + days * 864e5 : null, c.user.id, Date.now());
    audit.log(ctx, "token.created", { type: "token", id: num(r.lastInsertRowid) }, { name, scopes, services: sids });
    c.json(201, { id: num(r.lastInsertRowid), token: tok, note: "Ce jeton ne sera plus jamais affiché." });
  });
  router.delete("/api/admin/tokens/:id", (c) => {
    const ctx = A(c, "tokens:manage");
    db.prepare("UPDATE api_tokens SET revoked=1 WHERE id=?").run(+c.params.id);
    audit.log(ctx, "token.revoked", { type: "token", id: c.params.id });
    c.json(200, { revoked: true });
  });

  /* ---------- webhooks ---------- */
  router.get("/api/admin/webhooks", (c) => {
    A(c, "config:write");
    c.json(200, { enabled: cfg.webhooks, items: db.prepare("SELECT id,url,events,active,failures,created_at FROM webhooks ORDER BY id").all().map((w) => ({ ...w, active: !!w.active })), events: ["booking.created", "booking.cancelled", "booking.moved", "booking.status", "booking.paid", "waitlist.joined", "waitlist.offered", "waitlist.expired", "waitlist.converted", "ping"] });
  });
  router.post("/api/admin/webhooks", (c) => {
    const ctx = A(c, "config:write"); const b = c.body || {};
    if (!cfg.webhooks) throw new U.HttpError(409, "Webhooks désactivés sur cette instance : activez-les dans Système › Intégrations, carte « Réglages des intégrations ».");
    if (!/^https?:\/\/[^\s"'<>]+$/.test(b.url || "")) throw new U.HttpError(400, "URL invalide.");
    const secret = "whsec_" + U.rand(24);
    const ev = b.events && b.events !== "*" ? [].concat(b.events).join(",") : "*";
    const r = db.prepare("INSERT INTO webhooks(url,secret,events,created_at) VALUES(?,?,?,?)").run(b.url, secret, ev, Date.now());
    audit.log(ctx, "webhook.created", { type: "webhook", id: num(r.lastInsertRowid) }, { url: new URL(b.url).origin });
    c.json(201, { id: num(r.lastInsertRowid), secret, note: "Secret affiché une seule fois. Signature : en-tête x-rdv-signature = sha256=HMAC(secret, timestamp + '.' + corps)." });
  });
  router.patch("/api/admin/webhooks/:id", (c) => {
    const ctx = A(c, "config:write");
    if ((c.body || {}).active !== undefined) db.prepare("UPDATE webhooks SET active=?, failures=0 WHERE id=?").run(c.body.active ? 1 : 0, +c.params.id);
    audit.log(ctx, "webhook.updated", { type: "webhook", id: c.params.id }); c.json(200, { ok: true });
  });
  router.delete("/api/admin/webhooks/:id", (c) => { const ctx = A(c, "config:write"); db.prepare("DELETE FROM webhooks WHERE id=?").run(+c.params.id); audit.log(ctx, "webhook.deleted", { type: "webhook", id: c.params.id }); c.json(200, { deleted: true }); });
  router.post("/api/admin/webhooks/:id/test", (c) => { A(c, "config:write"); app.hooks.emit("ping", { message: "test" }); c.json(200, { queued: true }); });
  router.get("/api/admin/webhooks/:id/deliveries", (c) => { A(c, "config:write"); c.json(200, { items: db.prepare("SELECT id,event,status,attempts,http_code,error,created_at FROM webhook_deliveries WHERE webhook_id=? ORDER BY id DESC LIMIT 50").all(+c.params.id) }); });

  /* ---------- audit, courriels ---------- */
  router.get("/api/admin/audit", (c) => { A(c, "audit:read"); const items = audit.query(c.query); c.json(200, { schema: "rdv.audit/1", items, next_cursor: items.length ? items[items.length - 1].id : null }); });
  router.get("/api/admin/audit/export", (c) => {
    const ctx = A(c, "audit:read");
    const rows = audit.query({ ...c.query, limit: 100000 });
    audit.log(ctx, "audit.exported", {}, { count: rows.length, format: c.query.format || "csv" });
    if (c.query.format === "json") return c.text(200, JSON.stringify({ schema: "rdv.audit/1", items: rows }), "application/json", { "content-disposition": 'attachment; filename="audit.json"' });
    const head = ["id", "ts", "actor_type", "actor_id", "actor_label", "action", "target_type", "target_id", "ip", "via_token", "detail"];
    const csv = [head.join(",")].concat(rows.map((r) => [r.id, new Date(r.ts).toISOString(), r.actor_type, r.actor_id, r.actor_label, r.action, r.target_type, r.target_id, r.ip, r.via_token, JSON.stringify(r.detail)].map(U.csvCell).join(","))).join("\n");
    c.text(200, csv, "text/csv; charset=utf-8", { "content-disposition": 'attachment; filename="audit.csv"' });
  });
  router.get("/api/admin/retention", (c) => { A(c, "audit:read"); c.json(200, { audit_days: cfg.auditRetentionDays, ip_days: cfg.ipRetentionDays, outbox_days: 30, webhook_deliveries_days: 14, sms_queue_days: 14, rgpd: { purge_days: settings.get("rgpd_purge_days"), anonymize: settings.get("rgpd_anonymize"), ip_days: settings.get("rgpd_ip_days"), waitlist_days: settings.get("rgpd_waitlist_days") }, sessions: "à l'expiration" }); });
  /* ---------- RGPD : recherche, export, effacement d'une personne ---------- */
  const rgpdGuard = (c, perm, max) => {
    const ctx = A(c, perm);
    if (!limiter.hit("rgpd:" + (c.user ? "u" + c.user.id : "t" + c.token.id), max, 600000)) throw Object.assign(new U.HttpError(429, "Trop de requêtes sur les données personnelles. Réessayez dans quelques minutes."), { retryAfter: 300 });
    return ctx;
  };
  router.get("/api/admin/rgpd/person", (c) => { rgpdGuard(c, "config:write", 60); c.json(200, app.rgpd.brief(app.rgpd.person(c.query.email))); });
  router.get("/api/admin/rgpd/export", (c) => {
    const ctx = rgpdGuard(c, "config:write", 20);
    const data = app.rgpd.exportPerson(c.query.email);
    audit.log(ctx, "rgpd.exported", {}, { bookings: data.bookings.length, waitlist: data.waitlist.length, emails: data.emails.length });
    c.text(200, JSON.stringify(data, null, 2), "application/json; charset=utf-8", { "content-disposition": 'attachment; filename="donnees-personnelles.json"' });
  });
  router.post("/api/admin/rgpd/erase", (c) => {
    const ctx = rgpdGuard(c, "config:write", 10);
    if (c.token || !isOwner(c)) throw new U.HttpError(403, "Réservé à un propriétaire connecté.");
    const b = c.body || {};
    if (lcEq(b.confirm_email, b.email) === false) throw new U.HttpError(400, "Retapez l'adresse e-mail exacte pour confirmer.");
    c.json(200, app.rgpd.erase(ctx, b.email, { mode: b.mode, source: "admin" }));
  });
  const lcEq = (a, b) => typeof a === "string" && typeof b === "string" && a.trim().toLowerCase() === b.trim().toLowerCase() && a.trim() !== "";

  /* ---------- accès : fournisseurs de connexion (secrets chiffrés, jamais renvoyés) ---------- */
  const sessionOnly0 = (c) => { if (c.token) throw new U.HttpError(403, "Réservé à la session web."); };
  router.get("/api/admin/sso", (c) => { A(c, "config:write"); sessionOnly0(c); c.json(200, app.sso.view()); });
  router.put("/api/admin/sso", (c) => { const ctx = A(c, "config:write"); sessionOnly0(c); c.json(200, app.sso.save(c.body, ctx)); });
  router.delete("/api/admin/sso/:id", (c) => { const ctx = A(c, "config:write"); sessionOnly0(c); c.json(200, app.sso.remove(c.params.id, ctx)); });
  router.post("/api/admin/sso/:id/test", async (c) => {
    A(c, "config:write"); sessionOnly0(c);
    if (!limiter.hit("sso-test:" + c.user.id, 20, 600000)) throw new U.HttpError(429, "Trop d'essais.");
    c.json(200, await app.sso.test(c.params.id));
  });
  /* ---------- configuration SMTP (mot de passe chiffré, jamais renvoyé) ---------- */
  const SECRET_LOST = "Secret illisible, ressaisissez-le.";
  const smtpView = () => { const bad = app.mail.smtpUnreadable(); if (bad) return { source: "ui", ...bad, has_password: false, secret_unreadable: true, message: SECRET_LOST }; const c = app.mail.smtpConfig(); return c ? { source: c.source, host: c.host, port: c.port, secure: c.secure, user: c.user, from: c.from || "", has_password: !!c.pass } : { source: null }; };
  const sessionOnly = (c) => { if (c.token) throw new U.HttpError(403, "Réservé à la session web."); };
  router.get("/api/admin/smtp", (c) => { A(c, "config:write"); sessionOnly(c); c.json(200, smtpView()); });
  router.put("/api/admin/smtp", (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c); const b = c.body || {};
    const host = U.clean(b.host, 253).toLowerCase(), port = int(b.port, 1, 65535, "Port"), user = U.clean(b.user, 254), from = U.clean(b.from, 254);
    if (!/^[a-z0-9.-]+$/.test(host)) throw new U.HttpError(400, "Serveur invalide.");
    if (!["tls", "starttls", "none"].includes(b.secure)) throw new U.HttpError(400, "Sécurité invalide.");
    const prev = settings.raw("smtp");
    let pass_enc = prev && prev.pass_enc && U.tryDecrypt(cfg.secret, prev.pass_enc) !== null ? prev.pass_enc : null; // un mot de passe illisible n'est jamais conservé
    if (b.password) pass_enc = U.encrypt(cfg.secret, String(b.password).slice(0, 300));
    if (user && !pass_enc) throw new U.HttpError(400, "Mot de passe requis avec un identifiant.");
    if (from && !/^[^<>\r\n]*<[^<>\s]+@[^<>\s]+>$|^[^<>\s@]+@[^<>\s@]+$/.test(from)) throw new U.HttpError(400, "Expéditeur invalide.");
    settings.put("smtp", { host, port, secure: b.secure, user, pass_enc: user ? pass_enc : null, from });
    audit.log(ctx, "smtp.updated", { type: "settings" }, { host, port, secure: b.secure, user_set: !!user });
    const requeued = app.mail.requeueSkipped();
    c.json(200, { ...smtpView(), requeued });
  });
  router.delete("/api/admin/smtp", (c) => { const ctx = A(c, "config:write"); sessionOnly(c); settings.del("smtp"); audit.log(ctx, "smtp.removed", { type: "settings" }); c.json(200, smtpView()); });
  router.post("/api/admin/smtp/test", async (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c);
    const to = (c.body || {}).to || c.user.email; if (!U.validEmail(to)) throw new U.HttpError(400, "Adresse invalide.");
    const sc = app.mail.smtpConfig(); if (!sc) throw new U.HttpError(409, "SMTP non configuré.");
    if (!limiter.hit("smtp-test:" + c.user.id, 10, 600000)) throw new U.HttpError(429, "Trop d'essais.");
    try {
      await require("./smtp").send(sc, { to, subject: "Test d'envoi — " + (settings.get("brand_name") || cfg.appName), body: "Si vous lisez ce message, l'envoi d'e-mails fonctionne.\n" });
      audit.log(ctx, "smtp.test", {}, { to, ok: true }); c.json(200, { ok: true, to });
    } catch (e) { audit.log(ctx, "smtp.test", {}, { to, ok: false }); c.json(200, { ok: false, error: String(e.message).slice(0, 300) }); }
  });
  /* ---------- paiement par lien externe ---------- */
  router.post("/api/admin/bookings/:id/paid", (c) => {
    const ctx = A(c, "bookings:write"); const b = ownBooking(c, c.params.id);
    c.json(200, app.payment.markPaid(ctx, b.id, { via: c.token ? "api" : "admin" }).booking);
  });
  router.post("/api/admin/bookings/:id/restore-paid", (c) => {
    const ctx = A(c, "bookings:write"); const b = ownBooking(c, c.params.id);
    c.json(200, app.payment.restorePaid(ctx, b.id, { via: c.token ? "api" : "admin" }));
  });
  const payStatus = () => ({ enabled: settings.get("payment_enabled"), expiry_min: settings.get("payment_expiry_min"), webhook: { configured: app.payment.hasSecret(), active: app.payment.webhookEnabled(), url: `${cfg.publicUrl}/api/public/payment/confirm` } });
  router.get("/api/admin/payment", (c) => { A(c, "config:read"); c.json(200, payStatus()); });
  // le secret n'est affiché qu'une fois, à la génération (stocké chiffré, jamais relu)
  router.post("/api/admin/payment/secret", (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c);
    const secret = app.payment.generateSecret();
    audit.log(ctx, "payment.secret_generated", { type: "settings" });
    c.json(200, { secret, ...payStatus() });
  });
  router.delete("/api/admin/payment/secret", (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c);
    app.payment.revokeSecret(); audit.log(ctx, "payment.secret_revoked", { type: "settings" });
    c.json(200, payStatus());
  });
  router.get("/api/admin/outbox", (c) => { A(c, "config:write"); c.json(200, { smtp: !!app.mail.smtpConfig(), items: db.prepare("SELECT id,to_addr,subject,kind,status,attempts,last_error,created_at,sent_at FROM outbox ORDER BY id DESC LIMIT 50").all() }); });

  /* ---------- modèles de courriel : style global, textes par type et par langue, aperçu, test ---------- */
  const previews = new Map(); // id -> { uid, html, ts } : l'aperçu est servi par une page dédiée (CSP propre), jamais par srcdoc
  const tplStore = () => settings.raw("email_templates") || {};
  const checkType = (t) => { if (!E.TYPES.includes(t)) throw new U.HttpError(400, "err.tpl_type"); return t; };
  const checkLang = (l) => { if (!I.supported(l)) throw new U.HttpError(400, "err.tpl_lang"); return l; };
  router.get("/api/admin/email/config", (c) => {
    A(c, "config:write");
    const langs = I.langs(), store = tplStore(), defaults = {}, templates = {};
    for (const t of E.TYPES) { defaults[t] = {}; templates[t] = {}; for (const { code } of langs) {
      defaults[t][code] = { subject: I.t(code, `mail.${t}.subject`), body: I.t(code, `mail.${t}.body`) };
      const ov = (store[t] || {})[code] || {};
      templates[t][code] = { subject: ov.subject || "", body: ov.body || "", custom: !!(ov.subject || ov.body) };
    } }
    c.json(200, { layout: settings.get("email_layout"), layouts: E.LAYOUTS, langs, default_lang: app.L.defLang(), types: E.TYPES.map((id) => ({ id, labels: Object.fromEntries(langs.map((l) => [l.code, I.t(l.code, "mail.type." + id)])) })), tokens: E.TOKENS, templates, defaults,
      services: db.prepare("SELECT id,name FROM services ORDER BY position,id").all(), smtp: !!app.mail.smtpConfig() });
  });
  router.put("/api/admin/email/template", (c) => {
    const ctx = A(c, "config:write"); const b = c.body || {};
    const type = checkType(b.type), lang = checkLang(b.lang);
    const store = tplStore(); store[type] = store[type] || {};
    const subject = b.reset ? "" : E.normalizeField(b.subject || "", "subject"), body = b.reset ? "" : E.normalizeField(b.body || "", "body");
    if (subject || body) store[type][lang] = { subject, body }; else delete store[type][lang];
    if (!Object.keys(store[type]).length) delete store[type];
    settings.put("email_templates", store);
    audit.log(ctx, "email.template", { type: "settings" }, { type, lang, reset: !subject && !body });
    c.json(200, { ok: true, custom: !!(subject || body) });
  });
  /** Compose un exemple (réservation fictive) avec des textes éventuellement non enregistrés. */
  function sampleMessage(b, lang) {
    const type = checkType(b.type); checkLang(lang);
    if (b.layout !== undefined && !E.LAYOUTS.includes(b.layout)) throw new U.HttpError(400, "err.tpl_layout");
    let tpl = app.mail.template(type, lang, b.service_id ? +b.service_id : null);
    const subject = E.normalizeField(b.subject || "", "subject"), body = E.normalizeField(b.body || "", "body");
    tpl = { subject: subject || tpl.subject, body: body || tpl.body };
    const tz = settings.get("tz"), start = Date.now() + 3 * 864e5;
    const svc = b.service_id ? db.prepare("SELECT * FROM services WHERE id=?").get(+b.service_id) : null;
    const sample = { name: I.t(lang, "mail.preview_sample_name"), email: "client@example.org", lang, start, end: start + 3600000, ref: "AB3CD4EF", visio_url: "", client_tz: tz === "America/New_York" ? "Europe/Paris" : "America/New_York",
      service: { id: svc ? svc.id : null, name: svc ? svc.name : I.t(lang, "mail.preview_sample_service"), duration_min: svc ? svc.duration_min : 60, location: svc ? svc.location : "onsite", location_detail: svc ? svc.location_detail : "" } };
    const extra = type === "payment_pending" ? { payment_url: "https://pay.example.org/xxxx", payment_amount: "30,00 €", payment_note: I.t(lang, "pay.default_note"), payment_deadline: I.t(lang, "mail.pay.deadline", { until: "—" }) } : type === "cancellation" ? { reason: "—", reason_line: I.t(lang, "mail.reason_line", { reason: "—" }) } : type === "closure" ? { closure_info: I.t(lang, "mail.closure_info", { label: "—" }) } : {};
    return app.mail.compose(type, sample, { lang, token: type === "reminder" || type === "cancellation" || type === "closure" ? null : "preview-sample-token-0123456789", template: tpl, layout: b.layout, extra });
  }
  router.post("/api/admin/email/preview", (c) => {
    A(c, "config:write"); const b = c.body || {};
    const m = sampleMessage(b, checkLang(b.lang));
    for (const [k, v] of previews) if (Date.now() - v.ts > 600000) previews.delete(k);
    const id = U.rand(12); previews.set(id, { uid: c.user.id, html: m.html, ts: Date.now() });
    c.json(200, { id, url: `/admin/email-preview/${id}`, subject: m.subject, text: m.text });
  });
  router.get("/admin/email-preview/:id", (c) => {
    auth.resolve(c);
    const p = previews.get(c.params.id);
    if (!c.user || !p || p.uid !== c.user.id) throw new U.HttpError(404, "err.not_found");
    c.text(200, p.html, "text/html; charset=utf-8", { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'", "x-frame-options": "SAMEORIGIN" });
  });
  router.post("/api/admin/email/test", async (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c); const b = c.body || {};
    const to = c.user.email;
    if (!U.validEmail(to)) throw new U.HttpError(400, "Adresse invalide.");
    const m = sampleMessage(b, checkLang(b.lang));
    const sc = app.mail.smtpConfig(); if (!sc) throw new U.HttpError(409, "SMTP non configuré.");
    if (!limiter.hit("mail-test:" + c.user.id, 10, 600000)) throw new U.HttpError(429, "Trop d'essais.");
    try {
      await require("./smtp").send(sc, { to, subject: "[TEST] " + m.subject, body: m.text, html: m.html });
      audit.log(ctx, "email.test", {}, { to, type: b.type, lang: b.lang, ok: true }); c.json(200, { ok: true, to });
    } catch (e) { audit.log(ctx, "email.test", {}, { to, ok: false }); c.json(200, { ok: false, error: String(e.message).slice(0, 300) }); }
  });
  /* ---------- messages courts (webhook sortant générique) ---------- */
  const smsCheckType = (t) => { if (!app.sms.TYPES.includes(t)) throw new U.HttpError(400, "err.tpl_type"); return t; };
  router.get("/api/admin/sms", (c) => {
    A(c, "config:write");
    const langs = I.langs(), store = settings.raw("sms_templates") || {}, defaults = {}, templates = {};
    for (const t of app.sms.TYPES) { defaults[t] = {}; templates[t] = {}; for (const { code } of langs) {
      defaults[t][code] = I.t(code, "sms.tpl." + t);
      const ov = (store[t] || {})[code];
      templates[t][code] = { text: ov || "", custom: !!ov };
    } }
    c.json(200, { enabled: !!settings.get("sms_enabled"), ...app.sms.view(), max_len: app.sms.MAX_LEN, langs, default_lang: app.L.defLang(),
      types: app.sms.TYPES.map((id) => ({ id, labels: Object.fromEntries(langs.map((l) => [l.code, I.t(l.code, "mail.type." + id)])) })), tokens: E.TOKENS, templates, defaults, queue: app.sms.queue() });
  });
  router.put("/api/admin/sms/config", async (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c); const b = c.body || {};
    const before = app.sms.view();
    const r = await app.sms.setConfig({ url: b.url, secret: b.secret, clearSecret: b.clear_secret === true });
    // jamais le secret ni l'URL complète (le chemin peut en porter un) : origine et état seulement
    audit.log(ctx, "sms.config", { type: "settings" }, { url_origin: r.url ? new URL(r.url).origin : "", url_changed: r.url !== before.url, secret: b.clear_secret === true ? "cleared" : b.secret ? "set" : "unchanged" });
    c.json(200, r);
  });
  router.put("/api/admin/sms/template", (c) => {
    const ctx = A(c, "config:write"); const b = c.body || {};
    const type = smsCheckType(b.type), lang = checkLang(b.lang);
    const store = settings.raw("sms_templates") || {}; store[type] = store[type] || {};
    const text = b.reset ? "" : app.sms.normalizeText(b.text || "");
    if (text) store[type][lang] = text; else delete store[type][lang];
    if (!Object.keys(store[type]).length) delete store[type];
    settings.put("sms_templates", store);
    audit.log(ctx, "sms.template", { type: "settings" }, { type, lang, reset: !text });
    c.json(200, { ok: true, custom: !!text });
  });
  /** Exemple (réservation fictive) rendu avec un texte éventuellement non enregistré. */
  function smsSample(b) {
    const type = smsCheckType(b.type), lang = checkLang(b.lang);
    const text = typeof b.text === "string" && b.text.trim() ? app.sms.normalizeText(b.text) : app.sms.template(type, lang);
    const start = Date.now() + 3 * 864e5;
    const sample = { name: I.t(lang, "mail.preview_sample_name"), email: "client@example.org", phone: "", lang, start, end: start + 3600000, ref: "AB3CD4EF", visio_url: "", client_tz: null,
      service: { id: null, name: I.t(lang, "mail.preview_sample_service"), duration_min: 60, location: "onsite", location_detail: "" } };
    const extra = type === "cancellation" ? { reason: "—", reason_line: I.t(lang, "mail.reason_line", { reason: "—" }) } : {};
    return { lang, ...app.sms.compose(type, sample, { lang, token: type === "reminder" || type === "cancellation" ? null : "preview-sample-token-0123456789", template: text, extra }) };
  }
  router.post("/api/admin/sms/preview", (c) => { A(c, "config:write"); const m = smsSample(c.body || {}); c.json(200, { text: m.text, length: Array.from(m.text).length, max_len: app.sms.MAX_LEN }); });
  router.post("/api/admin/sms/test", async (c) => {
    const ctx = A(c, "config:write"); sessionOnly(c); const b = c.body || {};
    if (!app.sms.normalizePhone(b.to)) throw new U.HttpError(400, "err.sms_phone");
    const m = smsSample(b);
    if (!limiter.hit("sms-test:" + c.user.id, 10, 600000)) throw new U.HttpError(429, "Trop d'essais.");
    const r = await app.sms.test(b.to, m.text, m.lang);
    audit.log(ctx, "sms.test", {}, { ok: r.ok, http_code: r.http_code || null }); // jamais le numéro ni le texte
    c.json(200, r);
  });
  router.get("/api/admin/locales", (c) => { A(c, "config:write"); c.json(200, { langs: I.langs(), default: app.L.defLang() }); });
  router.post("/api/admin/mail/test", (c) => {
    const ctx = A(c, "config:write"); const to = (c.body || {}).to || (c.user && c.user.email);
    if (!U.validEmail(to)) throw new U.HttpError(400, "Adresse invalide.");
    app.mail.queue(to, "Test d'envoi", "Si vous lisez ce message, l'envoi d'e-mails fonctionne.", { kind: "test" });
    audit.log(ctx, "mail.test", {}, { to }); c.json(200, { queued: true, smtp: !!app.mail.smtpConfig() });
  });
}
module.exports = { register };
