"use strict";
const { num } = require("./db");

function make(db, cfg, hooks = {}) {
  const ins = db.prepare("INSERT INTO audit(ts,actor_type,actor_id,actor_label,action,target_type,target_id,detail,ip,via_token) VALUES(?,?,?,?,?,?,?,?,?,?)");
  function log(ctx, action, target = {}, detail = {}) {
    ctx = ctx || { actorType: "system" };
    const row = {
      ts: Date.now(), actor_type: ctx.actorType || "system", actor_id: ctx.actorId != null ? String(ctx.actorId) : null,
      actor_label: ctx.label || null, action, target_type: target.type || null, target_id: target.id != null ? String(target.id) : null,
      detail: JSON.stringify(detail || {}), ip: ctx.ip || null, via_token: ctx.viaToken ? 1 : 0,
    };
    const r = ins.run(row.ts, row.actor_type, row.actor_id, row.actor_label, row.action, row.target_type, row.target_id, row.detail, row.ip, row.via_token);
    const ev = { schema: "rdv.audit/1", id: num(r.lastInsertRowid), ...row, detail: detail || {} };
    if (cfg.auditStdout) process.stdout.write(JSON.stringify({ type: "audit", ...ev }) + "\n");
    if (hooks.onEvent) { try { hooks.onEvent(ev); } catch {} }
    return ev.id;
  }
  function query(q = {}) {
    const where = [], p = [];
    if (q.action) { where.push("action LIKE ? ESCAPE '\\'"); p.push(String(q.action).replace(/[%_\\]/g, "\\$&") + "%"); }
    if (q.actor) { where.push("(actor_label LIKE ? ESCAPE '\\' OR actor_id = ?)"); p.push("%" + String(q.actor).replace(/[%_\\]/g, "\\$&") + "%", q.actor); }
    if (q.from) { where.push("ts >= ?"); p.push(+q.from); }
    if (q.to) { where.push("ts <= ?"); p.push(+q.to); }
    if (q.cursor) { where.push("id < ?"); p.push(+q.cursor); }
    const limit = Math.min(Math.max(+q.limit || 100, 1), 1000);
    const rows = db.prepare(`SELECT * FROM audit ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`).all(...p, limit);
    return rows.map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
  }
  function purge() {
    const a = db.prepare("DELETE FROM audit WHERE ts < ?").run(Date.now() - cfg.auditRetentionDays * 864e5).changes;
    const b = db.prepare("UPDATE audit SET ip=NULL WHERE ip IS NOT NULL AND ts < ?").run(Date.now() - cfg.ipRetentionDays * 864e5).changes;
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
    return { deleted: Number(a), ipCleared: Number(b) };
  }
  return { log, query, purge };
}
module.exports = { make };
