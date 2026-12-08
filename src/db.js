"use strict";
const { DatabaseSync } = require("node:sqlite");

const MIGRATIONS = [
`
CREATE TABLE users(
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'staff',
  pw_hash TEXT, totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, oidc_sub TEXT UNIQUE,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, last_login INTEGER
);
CREATE TABLE sessions(
  id_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, ip TEXT, ua TEXT
);
CREATE TABLE resources(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'person', color TEXT NOT NULL DEFAULT '#5b4cf5',
  active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE availability(
  id INTEGER PRIMARY KEY, resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6), start_min INTEGER NOT NULL, end_min INTEGER NOT NULL CHECK(end_min > start_min)
);
CREATE TABLE exceptions(
  id INTEGER PRIMARY KEY, resource_id INTEGER REFERENCES resources(id) ON DELETE CASCADE,
  start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE services(
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  duration_min INTEGER NOT NULL, buffer_before INTEGER NOT NULL DEFAULT 0, buffer_after INTEGER NOT NULL DEFAULT 0,
  price_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'EUR',
  location TEXT NOT NULL DEFAULT 'onsite', location_detail TEXT NOT NULL DEFAULT '',
  visio_mode TEXT NOT NULL DEFAULT 'none', visio_url TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 1, min_notice_min INTEGER NOT NULL DEFAULT 120, max_days_ahead INTEGER NOT NULL DEFAULT 60,
  step_min INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0,
  questions TEXT NOT NULL DEFAULT '[]', color TEXT NOT NULL DEFAULT '#5b4cf5', require_phone INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE service_resources(
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE, PRIMARY KEY(service_id, resource_id)
);
CREATE TABLE bookings(
  id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, service_id INTEGER NOT NULL REFERENCES services(id),
  resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL,
  start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL, block_start INTEGER NOT NULL, block_end INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed', name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', answers TEXT NOT NULL DEFAULT '{}', token_hash TEXT NOT NULL UNIQUE,
  visio_url TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'public', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  cancelled_at INTEGER, cancel_reason TEXT NOT NULL DEFAULT '', ip TEXT
);
CREATE INDEX bookings_time ON bookings(start_ts);
CREATE INDEX bookings_block ON bookings(resource_id, block_start, block_end);
CREATE INDEX bookings_email ON bookings(email);
CREATE TABLE reminders_sent(booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, hours INTEGER NOT NULL, PRIMARY KEY(booking_id, hours));
CREATE TABLE waitlist(
  id INTEGER PRIMARY KEY, service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE, date TEXT NOT NULL,
  name TEXT NOT NULL, email TEXT NOT NULL, created_at INTEGER NOT NULL, notified_at INTEGER
);
CREATE TABLE outbox(
  id INTEGER PRIMARY KEY, to_addr TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, ics TEXT, kind TEXT NOT NULL DEFAULT 'mail',
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, send_after INTEGER NOT NULL,
  created_at INTEGER NOT NULL, sent_at INTEGER
);
CREATE TABLE api_tokens(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, prefix TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL,
  service_ids TEXT, expires_at INTEGER, last_used INTEGER, created_by INTEGER, created_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE webhooks(
  id INTEGER PRIMARY KEY, url TEXT NOT NULL, secret TEXT NOT NULL, events TEXT NOT NULL DEFAULT '*', active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE webhook_deliveries(
  id INTEGER PRIMARY KEY, webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, event TEXT NOT NULL, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, http_code INTEGER, error TEXT,
  next_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE audit(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, actor_type TEXT NOT NULL, actor_id TEXT, actor_label TEXT, action TEXT NOT NULL,
  target_type TEXT, target_id TEXT, detail TEXT NOT NULL DEFAULT '{}', ip TEXT, via_token INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX audit_ts ON audit(ts);
CREATE INDEX audit_action ON audit(action);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
`
ALTER TABLE users ADD COLUMN recovery TEXT;
`,
`
ALTER TABLE users ADD COLUMN manual_role INTEGER NOT NULL DEFAULT 0;
`,
`
ALTER TABLE bookings ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN anonymized_at INTEGER;
ALTER TABLE services ADD COLUMN cancel_limit_hours INTEGER;
ALTER TABLE services ADD COLUMN reminder_hours TEXT;
ALTER TABLE services ADD COLUMN min_notice_hours INTEGER;
CREATE TABLE annual_closures(
  id INTEGER PRIMARY KEY, label TEXT NOT NULL,
  start_month INTEGER NOT NULL CHECK(start_month BETWEEN 1 AND 12), start_day INTEGER NOT NULL CHECK(start_day BETWEEN 1 AND 31),
  end_month INTEGER NOT NULL CHECK(end_month BETWEEN 1 AND 12), end_day INTEGER NOT NULL CHECK(end_day BETWEEN 1 AND 31),
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
`,
`
ALTER TABLE bookings ADD COLUMN seats INTEGER NOT NULL DEFAULT 1;
ALTER TABLE services ADD COLUMN max_seats INTEGER NOT NULL DEFAULT 1;
ALTER TABLE services ADD COLUMN require_all_resources INTEGER NOT NULL DEFAULT 0;
ALTER TABLE resources ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
CREATE TABLE booking_resources(
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE, PRIMARY KEY(booking_id, resource_id)
);
CREATE INDEX booking_resources_res ON booking_resources(resource_id);
INSERT INTO booking_resources(booking_id, resource_id) SELECT id, resource_id FROM bookings WHERE resource_id IS NOT NULL;
ALTER TABLE waitlist ADD COLUMN status TEXT NOT NULL DEFAULT 'waiting';
ALTER TABLE waitlist ADD COLUMN seats INTEGER NOT NULL DEFAULT 1;
ALTER TABLE waitlist ADD COLUMN offered_at INTEGER;
ALTER TABLE waitlist ADD COLUMN expires_at INTEGER;
ALTER TABLE waitlist ADD COLUMN slot_start INTEGER;
ALTER TABLE waitlist ADD COLUMN slot_end INTEGER;
ALTER TABLE waitlist ADD COLUMN block_start INTEGER;
ALTER TABLE waitlist ADD COLUMN block_end INTEGER;
ALTER TABLE waitlist ADD COLUMN hold_resources TEXT;
ALTER TABLE waitlist ADD COLUMN resolved_at INTEGER;
ALTER TABLE waitlist ADD COLUMN booking_id INTEGER;
UPDATE waitlist SET status='offered' WHERE notified_at IS NOT NULL;
CREATE INDEX waitlist_lookup ON waitlist(service_id, date, status);
CREATE TABLE calendars_external(
  id INTEGER PRIMARY KEY, label TEXT NOT NULL, url_enc TEXT NOT NULL,
  resource_id INTEGER REFERENCES resources(id) ON DELETE CASCADE,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
  last_sync INTEGER, last_attempt INTEGER, last_status TEXT, last_error TEXT, last_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE external_events(
  id INTEGER PRIMARY KEY, calendar_id INTEGER NOT NULL REFERENCES calendars_external(id) ON DELETE CASCADE,
  uid TEXT NOT NULL, start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL, transp TEXT NOT NULL DEFAULT 'OPAQUE'
);
CREATE INDEX external_events_time ON external_events(start_ts, end_ts);
CREATE INDEX external_events_cal ON external_events(calendar_id);
`,
`
ALTER TABLE bookings ADD COLUMN lang TEXT;
ALTER TABLE bookings ADD COLUMN client_tz TEXT;
ALTER TABLE waitlist ADD COLUMN lang TEXT;
ALTER TABLE services ADD COLUMN reminder_tpl TEXT;
ALTER TABLE outbox ADD COLUMN html TEXT;
`,
`
ALTER TABLE services ADD COLUMN payment_url TEXT NOT NULL DEFAULT '';
ALTER TABLE services ADD COLUMN payment_note TEXT NOT NULL DEFAULT '';
ALTER TABLE services ADD COLUMN deposit_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN paid_at INTEGER;
ALTER TABLE bookings ADD COLUMN payment_expires_at INTEGER;
ALTER TABLE bookings ADD COLUMN token_enc TEXT;
CREATE INDEX bookings_pay ON bookings(status, payment_expires_at);
ALTER TABLE bookings ADD COLUMN sms_consent INTEGER NOT NULL DEFAULT 0;
CREATE TABLE sms_queue(
  id INTEGER PRIMARY KEY, ref TEXT NOT NULL, event TEXT NOT NULL, payload_enc TEXT,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, http_code INTEGER, error TEXT,
  next_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX sms_queue_state ON sms_queue(status, next_at);
CREATE INDEX sms_queue_ref ON sms_queue(ref);
`,
`
ALTER TABLE services ADD COLUMN client_choice INTEGER NOT NULL DEFAULT 0;
ALTER TABLE resources ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE resources ADD COLUMN photo BLOB;
ALTER TABLE resources ADD COLUMN photo_mime TEXT;
ALTER TABLE resources ADD COLUMN photo_hash TEXT;
ALTER TABLE bookings ADD COLUMN resource_chosen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE waitlist ADD COLUMN resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL;
`,
`
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
`,
// Migration 9 (v19-feat, isolée) : pas des créneaux par service (NULL = durée du service) ; indicateur « payé après expiration ».
`
ALTER TABLE services ADD COLUMN slot_step INTEGER;
ALTER TABLE bookings ADD COLUMN late_payment INTEGER NOT NULL DEFAULT 0;
`,
];

function open(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  let v = db.prepare("PRAGMA user_version").get().user_version;
  while (v < MIGRATIONS.length) {
    db.exec("BEGIN");
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version=${v + 1}`); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
    v++;
  }
  // base et journaux WAL : lisibles par le seul propriétaire (la base contient des données personnelles et des empreintes)
  for (const sfx of ["", "-wal", "-shm"]) { try { require("node:fs").chmodSync(file + sfx, 0o600); } catch { /* absent ou non modifiable */ } }
  return db;
}
function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
}
const num = (x) => (typeof x === "bigint" ? Number(x) : x);
module.exports = { open, tx, num, schemaVersion: MIGRATIONS.length };
