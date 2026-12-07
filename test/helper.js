"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.TICKET_MIN_MS = "0";

async function boot(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdv-test-"));
  Object.assign(process.env, { DATA_DIR: dir, LOG_REQUESTS: "false", BACKUP_AUTO: "false", ...env });
  delete require.cache[require.resolve("../src/config")];
  const { build } = require("../src/app");
  const app = build({ port: 0, host: "127.0.0.1" });
  const port = await app.start();
  const base = `http://127.0.0.1:${port}`;
  app.publicUrl = base;
  app.cfg.publicUrl = base;
  const api = async (method, url, body, { cookie, csrf, token, headers } = {}) => {
    const h = { "content-type": "application/json", ...(headers || {}) };
    if (cookie) h.cookie = cookie;
    if (csrf) h["x-csrf-token"] = csrf;
    if (token) h.authorization = "Bearer " + token;
    const r = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, headers: r.headers };
  };
  const session = async (email = "owner@example.org", password = "Un-mot-de-passe-solide-42") => {
    let r = await api("POST", "/api/admin/setup", { email, name: "Proprio", password });
    if (r.status === 409) r = await api("POST", "/api/admin/login", { email, password });
    const cookie = r.headers.get("set-cookie").split(";")[0];
    return { cookie, csrf: r.json.csrf, user: r.json.user };
  };
  const stop = async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { app, api, base, session, stop, dir };
}
/** Prochain jour de semaine donné (1=lundi) à au moins 3 jours d'ici, AAAA-MM-JJ dans le fuseau Europe/Paris. */
function nextWeekday(wd, minDays = 3) {
  const U = require("../src/util");
  let p = U.localParts(Date.now() + minDays * 864e5, "Europe/Paris");
  p = { y: p.y, m: p.m, d: p.d };
  while (U.weekdayOf(p) !== wd) p = U.addDays(p, 1);
  return U.dateStr(p);
}
module.exports = { boot, nextWeekday };
