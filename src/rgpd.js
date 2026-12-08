"use strict";
// RGPD : purge automatique, anonymisation, export et effacement d'une personne.
// Rien n'est actif par défaut (tous les réglages rgpd_* valent 0 / false).
const U = require("./util");
const { tx, num } = require("./db");
const DAY = 864e5;

function make(app) {
  const { db, settings, audit } = app;
  const lc = (e) => String(e || "").trim().toLowerCase();

  /* ---------- briques ---------- */
  const anonymizeRow = (id, now) => db.prepare("UPDATE bookings SET name='Anonymisé', email='', phone='', sms_consent=0, notes='', answers='{}', ip=NULL, visio_url='', cancel_reason='', token_enc=NULL, token_hash=?, anonymized_at=?, updated_at=? WHERE id=?")
    .run(U.sha256("anon:" + U.rand(24)), now, now, id);

  /** Supprime les courriels (file/archive) liés à des réservations (par référence) et, si `emails`, adressés à ces personnes. */
  function deleteMails({ refs = [], emails = [], before = null, onlySettled = false }) {
    let n = 0;
    app.sms.forget(refs); // messages courts en file (numéro + texte chiffrés) et leur journal, par référence
    for (const ref of refs) n += num(db.prepare("DELETE FROM outbox WHERE instr(body, ?) > 0").run("Référence : " + ref).changes);
    for (const e of emails) {
      if (!e) continue;
      n += num(db.prepare(`DELETE FROM outbox WHERE (lower(to_addr)=? OR instr(lower(body), ?) > 0 OR instr(lower(subject), ?) > 0)${before ? " AND created_at < ?" : ""}${onlySettled ? " AND status<>'pending'" : ""}`)
        .run(...[e, e, e].concat(before ? [before] : [])).changes);
    }
    return n;
  }
  /** Pour les adresses qui n'ont plus aucune réservation ni attente : retire l'adresse du journal d'audit et des charges utiles de webhooks. */
  function scrubEmails(emails) {
    let audit_labels = 0, webhooks = 0;
    for (const e of new Set(emails.filter(Boolean))) {
      if (db.prepare("SELECT 1 FROM bookings WHERE email=? COLLATE NOCASE").get(e) || db.prepare("SELECT 1 FROM waitlist WHERE email=? COLLATE NOCASE").get(e)) continue;
      audit_labels += num(db.prepare("UPDATE audit SET actor_label=NULL WHERE actor_type='public' AND lower(actor_label)=?").run(e).changes);
      webhooks += num(db.prepare("DELETE FROM webhook_deliveries WHERE instr(lower(payload), ?) > 0").run(e).changes);
    }
    return { audit_labels, webhooks };
  }

  /* ---------- purge périodique ---------- */
  function purge(now = Date.now()) {
    const s = settings.all();
    const out = { bookings_deleted: 0, bookings_anonymized: 0, ip_cleared: 0, waitlist_deleted: 0, mails_deleted: 0, audit_labels: 0, webhooks_deleted: 0 };
    tx(db, () => {
      const emails = [];
      if (s.rgpd_purge_days > 0) {
        const cut = now - s.rgpd_purge_days * DAY;
        const rows = db.prepare(`SELECT id,ref,email FROM bookings WHERE ${s.rgpd_anonymize ? "anonymized_at IS NULL AND " : ""}((status='cancelled' AND COALESCE(cancelled_at,updated_at) < ?) OR (status<>'cancelled' AND end_ts < ?))`).all(cut, cut);
        if (rows.length) {
          out.mails_deleted += deleteMails({ refs: rows.map((r) => r.ref), emails: [...new Set(rows.map((r) => lc(r.email)))], before: cut, onlySettled: true });
          for (const r of rows) {
            if (s.rgpd_anonymize) { anonymizeRow(r.id, now); out.bookings_anonymized++; }
            else { db.prepare("DELETE FROM bookings WHERE id=?").run(r.id); out.bookings_deleted++; }
            emails.push(lc(r.email));
          }
        }
      }
      if (s.rgpd_ip_days > 0) out.ip_cleared = num(db.prepare("UPDATE bookings SET ip=NULL WHERE ip IS NOT NULL AND created_at < ?").run(now - s.rgpd_ip_days * DAY).changes);
      if (s.rgpd_waitlist_days > 0) {
        const cut = now - s.rgpd_waitlist_days * DAY;
        const rows = db.prepare("SELECT id,email FROM waitlist WHERE created_at < ?").all(cut);
        for (const r of rows) db.prepare("DELETE FROM waitlist WHERE id=?").run(r.id);
        out.waitlist_deleted = rows.length;
        for (const r of rows) out.mails_deleted += num(db.prepare("DELETE FROM outbox WHERE kind='waitlist' AND lower(to_addr)=? AND created_at < ? AND status<>'pending'").run(lc(r.email), cut).changes);
        emails.push(...rows.map((r) => lc(r.email)));
      }
      if (emails.length) { const sc = scrubEmails(emails); out.audit_labels = sc.audit_labels; out.webhooks_deleted = sc.webhooks; }
    });
    const total = Object.values(out).reduce((a, b) => a + b, 0);
    if (total > 0) audit.log({ actorType: "system" }, "rgpd.purge", {}, out);
    return { ...out, total };
  }

  /* ---------- une personne ---------- */
  function person(email) {
    email = lc(email);
    if (!U.validEmail(email)) throw new U.HttpError(400, "Adresse e-mail invalide.");
    const now = Date.now();
    const bookings = db.prepare("SELECT * FROM bookings WHERE email=? COLLATE NOCASE ORDER BY start_ts").all(email);
    const waitlist = db.prepare("SELECT w.*, s.name service_name, (SELECT name FROM resources WHERE id=w.resource_id) provider_name FROM waitlist w LEFT JOIN services s ON s.id=w.service_id WHERE w.email=? COLLATE NOCASE ORDER BY w.id").all(email);
    const refs = bookings.map((b) => b.ref);
    const mails = db.prepare("SELECT * FROM outbox ORDER BY id").all().filter((m) => lc(m.to_addr) === email || m.body.toLowerCase().includes(email) || m.subject.toLowerCase().includes(email) || refs.some((r) => m.body.includes("Référence : " + r)));
    const upcoming = bookings.filter((b) => (b.status === "confirmed" || b.status === "pending_payment") && b.end_ts > now);
    return { email, bookings, waitlist, mails, upcoming };
  }
  const brief = (p) => ({ email: p.email, bookings: p.bookings.length, upcoming: p.upcoming.length, waitlist: p.waitlist.length, mails: p.mails.length,
    items: p.bookings.map((b) => ({ id: b.id, ref: b.ref, status: b.status, start: b.start_ts, service: (db.prepare("SELECT name FROM services WHERE id=?").get(b.service_id) || {}).name || null, upcoming: (b.status === "confirmed" || b.status === "pending_payment") && b.end_ts > Date.now() })) });

  function exportPerson(email) {
    const p = person(email);
    const auditRows = db.prepare("SELECT id,ts,action,target_type,target_id,ip FROM audit WHERE lower(actor_label)=? ORDER BY id").all(p.email);
    return {
      schema: "rdv.rgpd-export/1", exported_at: Date.now(), email: p.email,
      bookings: p.bookings.map((b) => ({ ...app.bookings.view(b), ip: b.ip, token_hash_present: true, updated_at: b.updated_at, cancelled_at: b.cancelled_at })),
      waitlist: p.waitlist.map((w) => ({ id: w.id, service: w.service_name, provider: w.provider_name || null, date: w.date, name: w.name, email: w.email, created_at: w.created_at, notified_at: w.notified_at })),
      emails: p.mails.map((m) => ({ id: m.id, to: m.to_addr, subject: m.subject, body: m.body, kind: m.kind, status: m.status, created_at: m.created_at, sent_at: m.sent_at })),
      audit_entries: auditRows,
    };
  }

  /** Efface ou anonymise les données d'une adresse. Refuse tant qu'un rendez-vous à venir est confirmé. */
  function erase(ctx, email, { mode, source = "admin" } = {}) {
    const p = person(email);
    if (p.upcoming.length) throw Object.assign(new U.HttpError(409, `${p.upcoming.length} rendez-vous à venir sont encore confirmés : annulez-les d'abord, puis recommencez.`), { extra: { upcoming: p.upcoming.length } });
    mode = mode || (settings.get("rgpd_anonymize") ? "anonymize" : "delete");
    if (![ "anonymize", "delete" ].includes(mode)) throw new U.HttpError(400, "Mode invalide.");
    const now = Date.now();
    const res = tx(db, () => {
      const r = { mode, bookings: 0, waitlist: 0, mails: 0, audit_labels: 0, webhooks: 0, booking_ids: p.bookings.map((b) => b.id) };
      r.mails = deleteMails({ refs: p.bookings.map((b) => b.ref), emails: [p.email] });
      for (const b of p.bookings) {
        if (mode === "anonymize") { if (!b.anonymized_at) anonymizeRow(b.id, now); } else db.prepare("DELETE FROM bookings WHERE id=?").run(b.id);
        r.bookings++;
      }
      r.waitlist = num(db.prepare("DELETE FROM waitlist WHERE email=? COLLATE NOCASE").run(p.email).changes);
      const sc = scrubEmails([p.email]); r.audit_labels = sc.audit_labels; r.webhooks = sc.webhooks;
      return r;
    });
    const { booking_ids, ...counts } = res;
    audit.log(ctx, "rgpd.erased", booking_ids.length ? { type: "booking", id: booking_ids[0] } : {}, { ...counts, booking_ids, source });
    return { ...counts, total: counts.bookings + counts.waitlist + counts.mails };
  }

  /** Preuve de propriété de l'adresse pour « supprimer mes données » : jeton signé (adresse + échéance), envoyé uniquement à cette adresse. Sans état en base. */
  const ERASE_TTL = 3600000;
  function eraseToken(email, now = Date.now()) {
    const payload = U.b64u(JSON.stringify({ e: lc(email), x: now + ERASE_TTL }));
    return payload + "." + U.hmac(app.cfg.secret, "erase:" + payload);
  }
  function checkEraseToken(code, email, now = Date.now()) {
    const [payload, sig] = String(code || "").split(".");
    if (!payload || !sig || !U.safeEqual(sig, U.hmac(app.cfg.secret, "erase:" + payload))) return false;
    try { const o = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); return o.e === lc(email) && o.x > now; } catch { return false; }
  }

  return { purge, person, brief, exportPerson, erase, eraseToken, checkEraseToken };
}
module.exports = { make };
