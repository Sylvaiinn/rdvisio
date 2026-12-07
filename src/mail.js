"use strict";
const U = require("./util");
const smtp = require("./smtp");
const { num } = require("./db");
const P = require("./policies");

function make(app) {
  const { db, settings, cfg } = app;
  function smtpConfig() {
    const ui = settings.raw("smtp");
    if (ui) return { host: ui.host, port: ui.port, secure: ui.secure, user: ui.user, pass: ui.pass_enc ? U.decrypt(cfg.secret, ui.pass_enc) : "", from: ui.from, source: "ui" };
    return cfg.smtp ? { ...cfg.smtp, source: "env" } : null;
  }
  const enqueue = db.prepare("INSERT INTO outbox(to_addr,subject,body,ics,kind,send_after,created_at) VALUES(?,?,?,?,?,?,?)");

  const fmt = (ms, opts) => new Intl.DateTimeFormat(settings.get("locale") === "en" ? "en-GB" : "fr-FR", { timeZone: settings.get("tz"), ...opts }).format(new Date(ms));
  const when = (ms) => fmt(ms, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  const brand = () => settings.get("brand_name") || cfg.appName;
  const vocab = () => settings.get("vocab");
  const manageUrl = (token) => `${cfg.publicUrl}/booking/${token}`;
  const LOC = { onsite: "Sur place", phone: "Par téléphone", visio: "En visioconférence", customer: "À votre adresse" };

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
    const loc = b.visio_url || b.service.location_detail || LOC[b.service.location] || "";
    const seq = Number.isInteger(b.sequence) && b.sequence > 0 ? b.sequence : 0;
    const l = ["BEGIN:VEVENT", `UID:${b.ref}@${new URL(cfg.publicUrl).hostname}`, `DTSTAMP:${z(b.updated_at || b.created_at || Date.now())}`, `SEQUENCE:${seq}`,
      `DTSTART:${z(b.start)}`, `DTEND:${z(b.end)}`, `SUMMARY:${esc(b.service.name + " — " + brand())}`, `LOCATION:${esc(loc)}`, `DESCRIPTION:${esc("Référence " + b.ref + ((b.seats || 1) > 1 ? "\nPlaces : " + b.seats : ""))}`,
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

  function queue(to, subject, body, opts = {}) {
    if (!U.validEmail(to)) return;
    enqueue.run(to, subject, body, opts.ics || null, opts.kind || "mail", opts.after || Date.now(), Date.now());
  }
  const money = (cents, cur) => new Intl.NumberFormat(settings.get("locale") === "en" ? "en-GB" : "fr-FR", { style: "currency", currency: cur || "EUR" }).format(cents / 100);
  const detail = (b) => [
    `${U.clean(b.service.name)}`, `Date : ${when(b.start)}`, `Durée : ${b.service.duration_min} min`,
    ...((b.seats || 1) > 1 ? [`Places : ${b.seats}` + (b.service.price_cents > 0 ? ` — Total : ${money(b.total_cents, b.service.currency)}` : "")] : []),
    b.visio_url ? `Visioconférence : ${b.visio_url}` : `Lieu : ${b.service.location_detail || LOC[b.service.location] || ""}`, `Référence : ${b.ref}`,
  ].join("\n");

  function bookingConfirmation(b, token) {
    const v = vocab(), foot = settings.get("footer");
    queue(b.email, `Confirmation de votre ${v.appointment} — ${brand()}`,
      `Bonjour ${b.name},\n\n${settings.get("confirm_text")}\n\n${detail(b)}\n\nModifier ou annuler : ${manageUrl(token)}\n\n${brand()}${foot ? "\n" + foot : ""}\n`, { ics: ics(b), kind: "confirmation" });
    const n = settings.get("notify_email");
    if (n) queue(n, `Nouveau ${v.appointment} : ${b.name}`, `${b.name} <${b.email}> ${b.phone || ""}\n\n${detail(b)}\n\nNotes : ${b.notes || "—"}\n`, { kind: "notification" });
  }
  function bookingCancelled(b, byClient) {
    const v = vocab();
    queue(b.email, `${v.appointment[0].toUpperCase() + v.appointment.slice(1)} annulé — ${brand()}`, `Bonjour ${b.name},\n\nVotre ${v.appointment} du ${when(b.start)} (${b.service.name}) est annulé.${b.cancel_reason ? "\nMotif : " + b.cancel_reason : ""}\n\nRéférence : ${b.ref}\n\n${brand()}\n`, { ics: ics(b, "CANCEL"), kind: "cancellation" });
    const n = settings.get("notify_email");
    if (n && byClient) queue(n, `Annulation : ${b.name}`, `${b.name} a annulé son ${v.appointment} du ${when(b.start)}.\n`, { kind: "notification" });
  }
  /** Prévient un client qu'une fermeture touche son rendez-vous (il n'est PAS annulé). Même style que l'annulation. */
  function bookingClosureNotice(b, label) {
    const v = vocab();
    queue(b.email, `${v.appointment[0].toUpperCase() + v.appointment.slice(1)} concerné par une fermeture — ${brand()}`, `Bonjour ${b.name},\n\nNous serons fermés${label ? " (" + label + ")" : ""} à la date de votre ${v.appointment} du ${when(b.start)} (${b.service.name}). Merci de nous contacter pour le déplacer ou l'annuler.\n\nRéférence : ${b.ref}\n\n${brand()}\n`, { kind: "closure" });
  }
  function bookingMoved(b, token) {
    const v = vocab();
    queue(b.email, `${v.appointment[0].toUpperCase() + v.appointment.slice(1)} déplacé — ${brand()}`, `Bonjour ${b.name},\n\nVotre ${v.appointment} a été déplacé :\n\n${detail(b)}\n${token ? "\nModifier ou annuler : " + manageUrl(token) + "\n" : ""}\n${brand()}\n`, { ics: ics(b), kind: "moved" });
  }
  /** Courriels de liste d'attente : chacun porte le lien de désinscription. kind = joined | offered | expired. */
  function waitlistMail(w, service, kind, x = {}) {
    const unsub = x.unsub || x.link && kind === "joined" && x.link;
    const foot = `\nNe plus recevoir de messages pour cette attente (désinscription) : ${unsub}\n\n${brand()}\n`;
    const seats = (w.seats || 1) > 1 ? ` (${w.seats} places)` : "";
    if (kind === "joined") {
      queue(w.email, `Liste d'attente — ${brand()}`, `Bonjour ${w.name},\n\nVous êtes inscrit(e) sur la liste d'attente de « ${service.name} » pour le ${w.date}${seats}. Nous vous écrirons si une place se libère.\n${foot}`, { kind: "waitlist" });
    } else if (kind === "offered") {
      const held = x.until ? `Une place vous est réservée jusqu'au ${when(x.until)}. Passé ce délai, elle sera proposée à la personne suivante. Réservez avec votre lien personnel :` : "Il sera attribué au premier qui réserve :";
      queue(w.email, `Un créneau s'est libéré — ${brand()}`, `Bonjour ${w.name},\n\nUn créneau s'est libéré le ${w.date} pour « ${service.name} »${seats}. ${held}\n${x.link}\n${foot}`, { kind: "waitlist" });
    } else if (kind === "expired") {
      queue(w.email, `Votre place n'est plus retenue — ${brand()}`, `Bonjour ${w.name},\n\nLe délai de réservation de la place proposée le ${w.date} pour « ${service.name} » est dépassé ; elle a été proposée à la personne suivante. Vous pouvez vous réinscrire sur la liste d'attente depuis la page de réservation.\n${foot}`, { kind: "waitlist" });
    }
  }
  /** Compatibilité : délègue à la liste d'attente v2. */
  function notifyWaitlist(raw) { return app.waitlist.onFreed(raw); }

  function reminders() {
    const now = Date.now();
    const services = new Map(db.prepare("SELECT * FROM services").all().map((x) => [x.id, x]));
    const hoursOf = new Map();
    for (const sv of services.values()) hoursOf.set(sv.id, [...P.reminderHours(sv, settings)].sort((x, y) => y - x));
    const maxH = Math.max(0, ...[...hoursOf.values()].flat());
    const rows = db.prepare("SELECT * FROM bookings WHERE status='confirmed' AND start_ts > ? AND start_ts <= ?").all(now, now + maxH * 3600000);
    const sent = db.prepare("SELECT 1 FROM reminders_sent WHERE booking_id=? AND hours=?");
    for (const raw of rows) {
      const hours = hoursOf.get(raw.service_id) || [];
      for (const h of hours) {
        if (raw.start_ts > now + h * 3600000 || sent.get(raw.id, h)) continue;
        db.prepare("INSERT OR IGNORE INTO reminders_sent(booking_id,hours) VALUES(?,?)").run(raw.id, h);
        // réservation tardive : si un rappel plus proche est déjà dans sa fenêtre, on n'envoie que celui-là
        if (hours.some((x) => x < h && raw.start_ts <= now + x * 3600000)) continue;
        const b = app.bookings.view(raw);
        queue(b.email, `Rappel : votre ${vocab().appointment} — ${brand()}`, `Bonjour ${b.name},\n\nPetit rappel de votre ${vocab().appointment} :\n\n${detail(b)}\n\nBesoin de modifier ? Utilisez le lien reçu dans votre e-mail de confirmation.\n\n${brand()}\n`, { kind: "reminder" });
      }
    }
  }

  async function flush() {
    const rows = db.prepare("SELECT * FROM outbox WHERE status='pending' AND send_after <= ? ORDER BY id LIMIT 20").all(Date.now());
    for (const m of rows) {
      const sc = smtpConfig();
      if (!sc) { db.prepare("UPDATE outbox SET status='skipped', last_error='SMTP non configuré' WHERE id=?").run(m.id); continue; }
      try {
        await smtp.send(sc, { to: m.to_addr, subject: m.subject, body: m.body, ics: m.ics });
        db.prepare("UPDATE outbox SET status='sent', sent_at=?, attempts=attempts+1, last_error=NULL WHERE id=?").run(Date.now(), m.id);
      } catch (e) {
        const attempts = m.attempts + 1;
        db.prepare("UPDATE outbox SET attempts=?, last_error=?, status=?, send_after=? WHERE id=?").run(attempts, String(e.message).slice(0, 300), attempts >= 5 ? "failed" : "pending", Date.now() + attempts * attempts * 60000, m.id);
      }
    }
    return rows.length;
  }
  function purge() { db.prepare("DELETE FROM outbox WHERE created_at < ?").run(Date.now() - 30 * 864e5); }

  return { smtpConfig, requeueSkipped: () => db.prepare("UPDATE outbox SET status='pending', last_error=NULL WHERE status='skipped' AND created_at > ?").run(Date.now() - 3 * 864e5).changes, bookingConfirmation, bookingCancelled, bookingMoved, bookingClosureNotice, notifyWaitlist, waitlistMail, reminders, flush, ics, icsFeed, queue, purge, pending: () => num(db.prepare("SELECT COUNT(*) c FROM outbox WHERE status='pending'").get().c) };
}
module.exports = { make };
