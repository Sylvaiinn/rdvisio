"use strict";
// Vérification de version (désactivée par défaut) et demande de mise à jour déposée dans un dossier d'échange.
// Le conteneur n'a JAMAIS accès à Docker : un service de l'hôte lit la demande (scripts/updater/rdvisio-updater.sh).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PKG = require("../package.json");
const CACHE_KEY = "update_cache";
const TTL_OK = 12 * 3600 * 1000;       // cache : 12 h
const TTL_ERR = 30 * 60 * 1000;        // après un échec : on ne réessaie pas avant 30 min
const TIMEOUT_MS = 10000;
const MAX_BYTES = 1024 * 1024;
const MAX_NOTES = 20000;
const UA = "rdvisio-update-check";     // volontairement sans version ni identifiant d'instance
const API_HOST = "api.github.com";
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/** x.y.z[-pre][+build] → {n:[x,y,z], pre:[...]} ou null. */
function parseSemver(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v == null ? "" : v).trim());
  if (!m) return null;
  return { n: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split(".") : [] };
}
/** -1, 0, 1 (précédence semver 2.0) ; null si l'une des versions est illisible. */
function compareSemver(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (+p !== +q) return +p < +q ? -1 : 1; }
    else if (pn !== qn) return pn ? -1 : 1;
    else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

function make(app, opts = {}) {
  const { cfg, db, settings, audit } = app;
  const startedAt = Date.now();
  const doFetch = (...a) => (opts.fetch || globalThis.fetch)(...a);
  const enabled = () => settings.get("update_check") === true;
  const repoOk = () => REPO_RE.test(cfg.updateRepo || "");
  const cache = () => settings.raw(CACHE_KEY) || null;

  /** Dossier d'échange monté et utilisable (sinon le bouton est masqué). */
  function updaterReady() {
    if (!cfg.updaterDir) return false;
    try { fs.accessSync(cfg.updaterDir, fs.constants.R_OK | fs.constants.W_OK); return fs.statSync(cfg.updaterDir).isDirectory(); } catch { return false; }
  }

  /** GET sans jeton, sans cookie ; les redirections ne sont suivies que vers api.github.com (HTTPS). */
  async function getJson(url) {
    for (let hop = 0; hop < 4; hop++) {
      const u = new URL(url);
      if (u.protocol !== "https:" || u.hostname !== API_HOST || u.username || u.password) throw new Error("Hôte non autorisé.");
      const r = await doFetch(u.href, {
        method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "user-agent": UA, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get("location");
        if (!loc) throw new Error("Redirection sans destination.");
        url = new URL(loc, u).href; continue;
      }
      if (r.status === 404) throw new Error("Aucune release publiée pour ce dépôt.");
      if (!r.ok) throw new Error("GitHub a répondu " + r.status + ".");
      const txt = await r.text();
      if (txt.length > MAX_BYTES) throw new Error("Réponse trop volumineuse.");
      return JSON.parse(txt);
    }
    throw new Error("Trop de redirections.");
  }

  let inflight = null;
  /** Interroge GitHub (si activé) et met le résultat en cache. `force` ignore le cache. */
  async function check({ force = false } = {}) {
    if (!enabled()) return { enabled: false };
    if (!repoOk()) { return remember({ error: "UPDATE_REPO invalide (attendu : propriétaire/dépôt)." }); }
    const c = cache();
    if (!force && c && Date.now() - c.checked_at < (c.error ? TTL_ERR : TTL_OK) && c.repo === cfg.updateRepo) return c;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const j = await getJson(`https://${API_HOST}/repos/${cfg.updateRepo}/releases/latest`);
        const v = parseSemver(j && j.tag_name);
        if (!v || j.draft || j.prerelease) throw new Error("Étiquette de release illisible.");
        const version = v.n.join(".") + (v.pre.length ? "-" + v.pre.join(".") : "");
        const url = typeof j.html_url === "string" && /^https:\/\/github\.com\/[^\s"'<>]+$/.test(j.html_url) ? j.html_url : "";
        return remember({ latest: version, notes: String(j.body || "").slice(0, MAX_NOTES), published_at: typeof j.published_at === "string" ? j.published_at.slice(0, 30) : "", url });
      } catch (e) {
        return remember({ error: String(e && e.name === "TimeoutError" ? "Délai dépassé." : e && e.message || e).slice(0, 200) }, c);
      } finally { inflight = null; }
    })();
    return inflight;
  }
  function remember(r, previous) {
    // en cas d'échec on garde la dernière version connue
    const keep = previous && previous.latest && r.error ? { latest: previous.latest, notes: previous.notes, published_at: previous.published_at, url: previous.url } : {};
    const out = { ...keep, ...r, repo: cfg.updateRepo, checked_at: Date.now() };
    settings.put(CACHE_KEY, out);
    return out;
  }

  /** Reflet du fichier status.json écrit par le service de l'hôte (champs filtrés). */
  function updaterStatus() {
    if (!updaterReady()) return null;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(cfg.updaterDir, "status.json"), "utf8").slice(0, 8192));
      const s = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
      return { state: s(j.state, 20), version: s(j.version, 40), message: s(j.message, 300), updated_at: Number.isFinite(+j.updated_at) ? +j.updated_at : 0 };
    } catch { return { state: "idle", version: "", message: "", updated_at: 0 }; }
  }
  const requestFile = () => path.join(cfg.updaterDir, "request.json");
  // Une demande ou un état « en cours » vieux de plus de 30 min est considéré périmé (service de l'hôte absent ou tombé).
  const STALE = 30 * 60 * 1000;
  const busy = () => {
    try { if (Date.now() - fs.statSync(requestFile()).mtimeMs < STALE) return true; } catch {}
    const s = updaterStatus();
    return !!(s && ["requested", "running"].includes(s.state) && Date.now() - s.updated_at < STALE);
  };

  function view(user) {
    const c = enabled() ? cache() : null;
    const current = PKG.version;
    const cmp = c && c.latest ? compareSemver(c.latest, current) : null;
    const available = cmp === 1;
    const ready = updaterReady();
    return {
      enabled: enabled(), repo: cfg.updateRepo,
      current, schema: app.db.prepare("PRAGMA user_version").get().user_version, schema_expected: require("./db").schemaVersion,
      started_at: startedAt,
      latest: c && c.latest || null, notes: c && c.notes || "", published_at: c && c.published_at || "", url: c && c.url || "",
      checked_at: c && c.checked_at || null, error: c && c.error || null,
      available, up_to_date: cmp !== null && cmp <= 0,
      updater_mounted: ready,
      can_update: ready && available && !!user && user.role === "owner" && !busy(),
      updater: ready ? updaterStatus() : null,
      backup: { auto: !!cfg.backupAuto, encrypted: !!cfg.backupKey, last: require("./backup").lastBackup(cfg), secret_included: (() => { const B = require("./backup"), l = B.lastBackup(cfg); return !!l && B.hasSecret(cfg, l.name); })() }, // last : { at, name, encrypted } ou null
    };
  }

  /** Dépose la demande (session web, propriétaire) ; l'hôte revérifie tout de son côté. */
  async function request(ctx, user) {
    const err = (status, message) => Object.assign(new Error(message), { status });
    if (!updaterReady()) throw err(409, "Le dossier d'échange n'est pas monté : mise à jour par bouton indisponible.");
    if (!enabled()) throw err(409, "La vérification de version est désactivée.");
    const c = await check({ force: true });
    if (c.error && !c.latest) throw err(502, "Vérification impossible : " + c.error);
    if (compareSemver(c.latest, PKG.version) !== 1) throw err(409, "Aucune version plus récente.");
    if (busy()) throw err(409, "Une mise à jour est déjà en cours.");
    const req = { id: crypto.randomBytes(8).toString("hex"), version: c.latest, from: PKG.version, requested_at: Date.now(), requested_by: user.email };
    const tmp = path.join(cfg.updaterDir, `.request-${req.id}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(req), { mode: 0o640 });
    fs.renameSync(tmp, requestFile());
    try { fs.writeFileSync(path.join(cfg.updaterDir, "status.json"), JSON.stringify({ state: "requested", version: req.version, message: "Demande déposée, en attente du service de l'hôte.", updated_at: Date.now() })); } catch {}
    audit.log(ctx, "system.update_requested", { type: "system" }, { from: PKG.version, to: req.version, repo: cfg.updateRepo });
    return req;
  }

  return { check, view, request, updaterReady, startedAt, enabled };
}
module.exports = { make, parseSemver, compareSemver, REPO_RE, TTL_OK };
