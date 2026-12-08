"use strict";
const U = require("./util");
const smtp = require("./smtp");
const { num } = require("./db");
const P = require("./policies");

function make(app) {
  const { db, settings, cfg } = app;
  function smtpConfig() {
    const ui = settings.raw("smtp");
    if (ui) {
      const pass = ui.pass_enc ? U.tryDecrypt(cfg.secret, ui.pass_enc) : "";
      if (pass === null) return null; // mot de passe illisible (secret applicatif différent) : SMTP considéré comme non configuré, voir smtpUnreadable()
      return { host: ui.host, port: ui.port, secure: ui.secure, user: ui.user, pass, from: ui.from, source: "ui" };
    }
    return cfg.smtp ? { ...cfg.smtp, source: "env" } : null;
  }
  /** Réglage SMTP enregistré dont le mot de passe ne peut plus être lu : { host, port, secure, user, from } ou null. */
  function smtpUnreadable() {
    const ui = settings.raw("smtp");
    return ui && ui.pass_enc && U.tryDecrypt(cfg.secret, ui.pass_enc) === null ? { host: ui.host, port: ui.port, secure: ui.secure, user: ui.user, from: ui.from || "" } : null;
  }
  const enqueue = db.prepare("INSERT INTO outbox(to_addr,subject,body,ics,kind,send_after,created_at) VALUES(?,?,?,?,?,?,?)");

  const I = require("./i18n");
  const E = require("./emailtpl");
  const L = app.L;
  const brand = () => settings.get("brand_name") || cfg.appName;
  const manageUrl = (token) => `${cfg.publicUrl}/booking/${token}`;
  const langOf = (b) => L.pick(b && b.lang);
  const kv = (lang) => (k, v) => I.t(lang, "mail.kv", { k, v });
  const locLabel = (lang, loc) => (loc ? I.t(lang, "mail.loc." + loc) : "");
  const LOC = new Proxy({}, { get: (_, loc) => (typeof loc === "string" ? locLabel(L.defLang(), loc) : undefined) });
  // abréviation du fuseau toujours issue de la même locale (CET / CEST / GMT+3) : « UTC+1 » en français et « CET » en anglais se contredisaient
  const tzAbbr = (ms, tz) => { try { const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ms)).find((x) => x.type === "timeZoneName"); return p ? p.value : tz; } catch { return tz; } };
  const when = (lang, ms, tz = settings.get("tz")) => I.fmt(lang, ms, tz, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " " + tzAbbr(ms, tz);
  const validTz = (z) => typeof z === "string" && z.length <= 64 && U.validTz(z);

  const z = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z/, "Z");
  const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
  /** Pliage RFC 5545 : 75 octets au plus par ligne (espace de continuation compris), sans couper un caractère UTF-8. */
  function fold(line) {
    const out = []; let cur = "", n = 0, limit = 75;
    for (const ch of line) {
      const w = Buffer.byteLength(ch);
      if (n + w > limit) { out.push(cur); cur = " "; n = 1; limit = 75; }
      cur += ch; n += w;
    }
    out.push(cur);
    return out.join("\r\n");
  }
  const organizerAddr = () => { const f = (smtpConfig() || {}).from || ""; const m = /<([^>]+)>/.exec(f) || [null, f]; return U.validEmail(m[1]) ? m[1] : "noreply@" + new URL(cfg.publicUrl).hostname; };
  /** Lignes VEVENT. METHOD:PUBLISH (flux) n'a ni ORGANIZER ni ATTENDEE ; REQUEST/CANCEL (courriel, téléchargement) les portent. */
  function vevent(b, method) {
    const lang = langOf(b), loc = b.visio_url || b.service.location_detail || locLabel(lang, b.service.location) || "";
    const seq = Number.isInteger(b.sequence) && b.sequence > 0 ? b.sequence : 0;
    const l = ["BEGIN:VEVENT", `UID:${b.ref}@${new URL(cfg.publicUrl).hostname}`, `DTSTAMP:${z(b.updated_at || b.created_at || Date.now())}`, `SEQUENCE:${seq}`,
      `DTSTART:${z(b.start)}`, `DTEND:${z(b.end)}`, `SUMMARY:${esc(b.service.name + " — " + brand())}`, `LOCATION:${esc(loc)}`, `DESCRIPTION:${esc(I.t(lang, "mail.ics.description", { ref: b.ref }) + ((b.seats || 1) > 1 ? "\n" + I.t(lang, "mail.detail.seats") + " : " + b.seats : "") + (b.provider_name ? "\n" + I.t(lang, "mail.detail.provider") + " : " + b.provider_name : ""))}`,
      `STATUS:${method === "CANCEL" || b.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`];
    if (method !== "PUBLISH") { l.push(`ORGANIZER;CN="${param(brand())}":mailto:${organizerAddr()}`); if (U.validEmail(b.email)) l.push(`ATTENDEE;CN="${param(b.name || b.email)}";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${b.email}`); }
    l.push("END:VEVENT");
    return l;
  }
  const param = (v) => String(v).replace(/[\x00-\x1f\x7f"]/g, " ");
  const crlf = (lines) => lines.map(fold).join("\r\n") + "\r\n";
  /** Objet iTIP : REQUEST (création, déplacement), CANCEL (annulation, SEQUENCE déjà incrémenté en base), PUBLISH (flux). */
  function ics(b, method) {
    method = method || (b.status === "cancelled" ? "CANCEL" : "REQUEST");
    return crlf(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//rdv//FR", "CALSCALE:GREGORIAN", `METHOD:${method}`, ...vevent(b, method), "END:VCALENDAR"]);
  }
  function icsFeed(rows) {
    return crlf(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//rdv//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${esc(brand())}`, ...rows.flatMap((b) => vevent(b, "PUBLISH")), "END:VCALENDAR"]);
  }

  const enqueueHtml = db.prepare("INSERT INTO outbox(to_addr,subject,body,html,ics,kind,send_after,created_at) VALUES(?,?,?,?,?,?,?,?)");
  function queue(to, subject, body, opts = {}) {
    if (!U.validEmail(to)) return;
    enqueueHtml.run(to, String(subject).replace(/[\r\n]+/g, " "), body, opts.html || null, opts.ics || null, opts.kind || "mail", opts.after || Date.now(), Date.now());
  }

  /* ---------- valeurs, modèles et rendu ---------- */
  const money = (lang, cents, cur) => new Intl.NumberFormat(lang === "en" ? "en-GB" : "fr-FR", { style: "currency", currency: cur || "EUR" }).format(cents / 100);
  function detailRows(b, lang) {
    const T = (k) => I.t(lang, k), tz = settings.get("tz");
    const rows = [[T("mail.detail.service"), U.clean(b.service.name)],
      [T("mail.detail.date"), when(lang, b.start)], [T("mail.detail.duration"), I.t(lang, "book.min", { n: b.service.duration_min })],
      b.visio_url ? [T("mail.detail.visio"), b.visio_url] : [T("mail.detail.place"), b.service.location_detail || locLabel(lang, b.service.location)], [T("mail.detail.ref"), b.ref]];
    if ((b.seats || 1) > 1) rows.splice(3, 0, [T("mail.detail.seats"), String(b.seats) + (b.service.price_cents > 0 ? " — " + I.t(lang, "mail.seats_total", { total: money(lang, b.total_cents, b.service.currency) }) : "")]);
    if (validTz(b.client_tz) && b.client_tz !== tz) rows.splice(2, 0, [T("mail.detail.your_time") + " (" + b.client_tz.replace(/_/g, " ") + ")", when(lang, b.start, b.client_tz)]);
    if (b.provider_name) rows.splice(1, 0, [T("mail.detail.provider"), U.clean(b.provider_name)]); // seulement si le client a choisi son prestataire
    return rows;
  }
  function values(b, lang, extra = {}) {
    const v = L.vocab(lang), tz = settings.get("tz"), d = (o) => I.fmt(lang, b.start, tz, o), ct = validTz(b.client_tz) && b.client_tz !== tz ? b.client_tz : "";
    return {
      client_name: U.clean(b.name, 120), service: U.clean(b.service.name), date: d({ weekday: "long", day: "numeric", month: "long", year: "numeric" }), time: d({ hour: "2-digit", minute: "2-digit" }),
      date_time: when(lang, b.start), duration: I.t(lang, "book.min", { n: b.service.duration_min }), location: b.visio_url || b.service.location_detail || locLabel(lang, b.service.location),
      ref: b.ref, brand: brand(), appointment: v.appointment, appointment_cap: v.appointment_cap, manage_url: "", cancel_url: "", move_url: "", calendar_url: "", visio_url: b.visio_url || "",
      reason: "", reason_line: "", closure_info: "", payment_url: "", payment_amount: "", payment_note: "", payment_deadline: "", confirm_text: L.text("confirm_text", lang), footer: settings.get("footer") || "",
      provider_name: b.provider_name ? U.clean(b.provider_name) : "", client_time: ct ? I.fmt(lang, b.start, ct, { hour: "2-digit", minute: "2-digit" }) : "", client_tz: ct, timezone: tz, ...extra,
    };
  }
  /** Modèle effectif : texte d'usine de la langue < modèle global (réglage) < modèle propre au service (rappels). */
  function template(type, lang, serviceId) {
    let tpl = { subject: I.t(lang, `mail.${type}.subject`), body: I.t(lang, `mail.${type}.body`) };
    const apply = (ov) => { if (ov && typeof ov.subject === "string" && ov.subject.trim()) tpl.subject = ov.subject; if (ov && typeof ov.body === "string" && ov.body.trim()) tpl.body = ov.body; };
    apply(((settings.raw("email_templates") || {})[type] || {})[lang]);
    if (type === "reminder" && serviceId) {
      const r = db.prepare("SELECT reminder_tpl FROM services WHERE id=?").get(serviceId);
      try { if (r && r.reminder_tpl) apply(JSON.parse(r.reminder_tpl)[lang]); } catch { /* modèle de service illisible : on garde le global */ }
    }
    return tpl;
  }
  const layoutOpts = (lang) => ({ layout: settings.get("email_layout"), lang, brand: brand(), color: settings.get("brand_color"), logoUrl: app.brand.logoUrl(true), footer: settings.get("footer") || "", kv: kv(lang) });
  /** Compose un message client { subject, text, html } dans la langue de la réservation. */
  function compose(type, b, o = {}) {
    const lang = o.lang || langOf(b), vals = values(b, lang, o.extra);
    const actions = [];
    if (o.token) {
      const m = manageUrl(o.token);
      Object.assign(vals, { manage_url: m, cancel_url: m + "?do=cancel", move_url: m + "?do=move", calendar_url: m + "/ics" });
      if (type === "payment_pending") actions.push({ label: I.t(lang, "mail.action.pay"), url: vals.payment_url, primary: true }, { label: I.t(lang, "mail.action.cancel"), url: vals.cancel_url }, { label: I.t(lang, "mail.action.move"), url: vals.move_url });
      if (type === "confirmation" || type === "moved") {
        actions.push({ label: I.t(lang, "mail.action.cancel"), url: vals.cancel_url }, { label: I.t(lang, "mail.action.move"), url: vals.move_url });
        if (!o.unpaid) actions.push({ label: I.t(lang, "mail.action.calendar"), url: vals.calendar_url }); // pas d'agenda tant que non payé
      }
    }
    const tpl = o.template || template(type, lang, b.service && b.service.id);
    return { lang, ...E.render(tpl, vals, { ...layoutOpts(lang), ...(o.layout ? { layout: o.layout } : {}), detailRows: detailRows(b, lang), actions }) };
  }
  /** Message interne ou fixe : les données variables passent par des valeurs, jamais concaténées dans le modèle. */
  function plain(lang, subject, paras, { rows, actions, after = [] } = {}) {
    const vals = { s_subject: subject }; const tok = (p, i) => { vals["p" + i] = p; return "{{p" + i + "}}"; };
    const body = paras.map(tok);
    if (rows) body.push("{{details}}");
    body.push(...after.map((p, i) => tok(p, 50 + i)));
    return E.render({ subject: "{{s_subject}}", body: body.join("\n\n") }, vals, { ...layoutOpts(lang), detailRows: rows || [], actions: actions || [] });
  }
  const send = (to, m, kind, extra = {}) => queue(to, m.subject, m.text, { html: m.html, kind, ...extra });

  function bookingConfirmation(b, token) {
    send(b.email, compose("confirmation", b, { token }), "confirmation", { ics: ics(b) });
    app.sms.notify("confirmation", b, { token });
    const n = settings.get("notify_email");
    if (n) {
      const lang = L.defLang(), v = L.vocab(lang);
      send(n, plain(lang, I.t(lang, "mail.staff_new.subject", { appointment: v.appointment, name: b.name }), [`${b.name} <${b.email}> ${b.phone || ""}`.trim()], { rows: detailRows(b, lang), after: [I.t(lang, "mail.staff_notes", { notes: b.notes || "—" })] }), "notification");
    }
  }
  function bookingCancelled(b, byClient, { unpaid = false } = {}) {
    const lang = langOf(b), reason = b.cancel_reason || "";
    // réservation jamais payée : le client n'a reçu aucune invitation, donc pas d'annulation d'agenda
    send(b.email, compose("cancellation", b, { extra: reason ? { reason, reason_line: I.t(lang, "mail.reason_line", { reason }) } : {} }), "cancellation", unpaid ? {} : { ics: ics(b, "CANCEL") });
    if (!unpaid) app.sms.notify("cancellation", b);
    const n = settings.get("notify_email");
    if (n && byClient) { const dl = L.defLang(), v = L.vocab(dl); send(n, plain(dl, I.t(dl, "mail.staff_cancel.subject", { name: b.name }), [I.t(dl, "mail.staff_cancel.body", { name: b.name, appointment: v.appointment, date_time: when(dl, b.start) })]), "notification"); }
  }
  /** Prévient un client qu'une fermeture touche son rendez-vous (il n'est PAS annulé). */
  function bookingClosureNotice(b, label) {
    const lang = langOf(b);
    send(b.email, compose("closure", b, { extra: label ? { closure_info: I.t(lang, "mail.closure_info", { label }) } : {} }), "closure");
  }
  function bookingMoved(b, token, { unpaid = false } = {}) {
    if (unpaid) return send(b.email, compose("moved", withoutVisio(b), { token, unpaid: true }), "moved");
    send(b.email, compose("moved", b, { token }), "moved", { ics: ics(b) });
    app.sms.notify("moved", b, { token });
  }
  const withoutVisio = (b) => ({ ...b, visio_url: "" });
  /** Valeurs des jetons de paiement pour une réservation en attente (instruction : texte du service, sinon texte par défaut). */
  function paymentExtra(b, lang) {
    const sv = app.bookings.getService(b.service.id), cv = app.payment.clientView(b, sv);
    if (!cv) return {};
    const amount = money(lang, cv.amount_cents, cv.currency) + (cv.amount_cents > 0 ? " (" + I.t(lang, cv.is_deposit ? "pay.kind_deposit" : "pay.kind_full") + ")" : "");
    return { payment_url: cv.url, payment_amount: cv.amount_cents > 0 ? amount : "—", payment_note: cv.note || I.t(lang, "pay.default_note"),
      payment_deadline: cv.expires_at ? I.t(lang, "mail.pay.deadline", { until: when(lang, cv.expires_at) }) : "" };
  }
  /** Réservation créée sur un service à paiement par lien : pas de confirmation ni d'ICS avant le paiement. */
  function bookingPending(b, token) {
    const lang = langOf(b);
    send(b.email, compose("payment_pending", withoutVisio(b), { token, extra: paymentExtra(b, lang) }), "payment_pending");
  }
  /** Courriels de liste d'attente (modèle HTML via plain()) : chacun porte le lien de désinscription. kind = joined | offered | expired. */
  function waitlistMail(w, service, kind, x = {}) {
    const lang = L.pick(w.lang), tz = settings.get("tz");
    const unsub = x.unsub || (x.link && kind === "joined" && x.link);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? I.fmt(lang, U.zonedToUtc(+w.date.slice(0, 4), +w.date.slice(5, 7), +w.date.slice(8), 12, 0, tz), tz, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : w.date;
    const seats = (w.seats || 1) > 1 ? " " + I.t(lang, "wlm.seats", { n: w.seats }) : "";
    // créneau précis retenu (mode « premier inscrit ») : l'heure figure dans le courriel
    const at = kind === "offered" && w.slot_start != null ? I.t(lang, "wlm.at", { time: I.fmt(lang, w.slot_start, tz, { hour: "2-digit", minute: "2-digit" }) }) : "";
    const vars = { brand: brand(), name: w.name, service: service.name, date, seats, at };
    const pn = w.resource_id != null ? (db.prepare("SELECT name FROM resources WHERE id=?").get(w.resource_id) || {}).name : null;
    const provLine = pn ? [I.t(lang, "wlm.provider", { name: pn })] : [];
    const unsubAction = unsub ? [{ label: I.t(lang, "wlm.unsub"), url: unsub }] : [];
    if (kind === "joined") {
      send(w.email, plain(lang, I.t(lang, "wlm.joined.subject", vars), [I.t(lang, "wlm.joined.body", vars), ...provLine], { actions: unsubAction }), "waitlist");
    } else if (kind === "offered") {
      const held = x.until ? I.t(lang, "wlm.offered.held", { until: when(lang, x.until) }) : I.t(lang, "wlm.offered.first");
      send(w.email, plain(lang, I.t(lang, "wlm.offered.subject", vars), [I.t(lang, "wlm.offered.body", { ...vars, held }), ...provLine], { actions: [{ label: I.t(lang, "wlm.offered.button"), url: x.link, primary: true }, ...unsubAction] }), "waitlist");
    } else if (kind === "expired") {
      send(w.email, plain(lang, I.t(lang, "wlm.expired.subject", vars), [I.t(lang, "wlm.expired.body", vars), ...provLine], { actions: unsubAction }), "waitlist");
    }
  }
  /** Courriel de preuve de propriété pour « supprimer mes données » : le lien n'est envoyé qu'à l'adresse concernée. */
  function eraseConfirm(email, lang, link) {
    lang = L.pick(lang);
    send(email, plain(lang, I.t(lang, "erm.subject", { brand: brand() }), [I.t(lang, "erm.body", { brand: brand() })], { actions: [{ label: I.t(lang, "erm.button"), url: link, primary: true }] }), "erase");
  }
  /** Compatibilité : délègue à la liste d'attente v2. */
  function notifyWaitlist(raw) { return app.waitlist.onFreed(raw); }

  function reminders() {
    const now = Date.now();
    const services = new Map(db.prepare("SELECT * FROM services").all().map((x) => [x.id, x]));
    const hoursOf = new Map();
    for (const sv of services.values()) hoursOf.set(sv.id, [...P.reminderHours(sv, settings)].sort((x, y) => y - x));
    const maxH = Math.max(0, ...[...hoursOf.values()].flat());
    // rappels : seulement les réservations confirmées (donc payées quand le paiement est actif)
    const rows = db.prepare("SELECT * FROM bookings WHERE status='confirmed' AND start_ts > ? AND start_ts <= ?").all(now, now + maxH * 3600000);
    const sent = db.prepare("SELECT 1 FROM reminders_sent WHERE booking_id=? AND hours=?");
    for (const raw of rows) {
      const hours = hoursOf.get(raw.service_id) || [];
      for (const h of hours) {
        if (raw.start_ts > now + h * 3600000 || sent.get(raw.id, h)) continue;
        db.prepare("INSERT OR IGNORE INTO reminders_sent(booking_id,hours) VALUES(?,?)").run(raw.id, h);
        // réservation (ou déplacement) faite après le début de la fenêtre de ce rappel : le client vient d'être prévenu, on le marque envoyé sans l'envoyer
        if ((raw.updated_at || raw.created_at || 0) > raw.start_ts - h * 3600000) continue;
        // réservation tardive : si un rappel plus proche est déjà dans sa fenêtre, on n'envoie que celui-là
        if (hours.some((x) => x < h && raw.start_ts <= now + x * 3600000)) continue;
        const b = app.bookings.view(raw);
        send(b.email, compose("reminder", b), "reminder");
        app.sms.notify("reminder", b);
      }
    }
  }

  async function flush() {
    const rows = db.prepare("SELECT * FROM outbox WHERE status='pending' AND send_after <= ? ORDER BY id LIMIT 20").all(Date.now());
    for (const m of rows) {
      const sc = smtpConfig();
      if (!sc) { db.prepare("UPDATE outbox SET status='skipped', last_error='SMTP non configuré' WHERE id=?").run(m.id); continue; }
      try {
        await smtp.send(sc, { to: m.to_addr, subject: m.subject, body: m.body, html: m.html, ics: m.ics, icsName: "invitation.ics" });
        db.prepare("UPDATE outbox SET status='sent', sent_at=?, attempts=attempts+1, last_error=NULL WHERE id=?").run(Date.now(), m.id);
      } catch (e) {
        const attempts = m.attempts + 1;
        db.prepare("UPDATE outbox SET attempts=?, last_error=?, status=?, send_after=? WHERE id=?").run(attempts, String(e.message).slice(0, 300), attempts >= 5 ? "failed" : "pending", Date.now() + attempts * attempts * 60000, m.id);
      }
    }
    return rows.length;
  }
  function purge() { db.prepare("DELETE FROM outbox WHERE created_at < ?").run(Date.now() - 30 * 864e5); }

  return { smtpConfig, smtpUnreadable, requeueSkipped: () => db.prepare("UPDATE outbox SET status='pending', last_error=NULL WHERE status='skipped' AND created_at > ?").run(Date.now() - 3 * 864e5).changes, compose, plain, template, values, detailRows, layoutOpts, bookingConfirmation, bookingPending, paymentExtra, bookingCancelled, bookingMoved, bookingClosureNotice, notifyWaitlist, waitlistMail, eraseConfirm, reminders, flush, ics, icsFeed, queue, purge, pending: () => num(db.prepare("SELECT COUNT(*) c FROM outbox WHERE status='pending'").get().c) };
}
module.exports = { make };
