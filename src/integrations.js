"use strict";
// Intégrations sortantes et MCP réglables depuis l'administration (n13). Chaque réglage a un équivalent en variable d'environnement
// (MCP_ENABLED, WEBHOOKS_ENABLED, ALLOW_PRIVATE_WEBHOOKS, SIEM_URL / SIEM_SECRET) : si la variable est définie, elle PRIME et le réglage est ignoré.
// Les propriétés cfg.mcp, cfg.webhooks, cfg.allowPrivateWebhooks et cfg.siem deviennent des accesseurs : le reste du code ne change pas.
const U = require("./util");

const SECRET_KEY = "siem_secret_enc";

function make(app, overrides = {}) {
  const { cfg, settings } = app;
  const locked = (k, envKey) => !!(cfg.envLocked && cfg.envLocked[envKey]) || Object.prototype.hasOwnProperty.call(overrides, k);
  const fixed = { mcp: cfg.mcp, webhooks: cfg.webhooks, allowPrivateWebhooks: cfg.allowPrivateWebhooks, siem: cfg.siem };
  const siemSecret = () => { const enc = settings.raw(SECRET_KEY); if (!enc) return ""; return U.tryDecrypt(cfg.secret, enc) || ""; };
  const siemFromSettings = () => { const url = settings.get("siem_url"); return url ? { url, secret: siemSecret() } : null; };
  const over = {}; // affectations directes (tests, appels internes) : même statut qu'une variable d'environnement
  const define = (name, envKey, read) => Object.defineProperty(cfg, name, {
    configurable: true, enumerable: true,
    get: () => (name in over ? over[name] : locked(name, envKey) ? fixed[name] : read()),
    set: (v) => { over[name] = v; },
  });
  define("mcp", "mcp", () => settings.get("mcp_enabled"));
  define("webhooks", "webhooks", () => settings.get("webhooks_enabled"));
  define("allowPrivateWebhooks", "allowPrivateWebhooks", () => settings.get("webhooks_allow_private"));
  define("siem", "siem", siemFromSettings);

  const src = (name, envKey) => (name in over || locked(name, envKey) ? "env" : "setting");
  /** Vue d'administration : jamais de secret, seulement s'il est défini. */
  function view() {
    const sv = settings.get("siem_url");
    return {
      mcp: { enabled: settings.get("mcp_enabled"), effective: !!cfg.mcp, source: src("mcp", "mcp") },
      webhooks: { enabled: settings.get("webhooks_enabled"), allow_private: settings.get("webhooks_allow_private"), effective: !!cfg.webhooks, allow_private_effective: !!cfg.allowPrivateWebhooks, source: src("webhooks", "webhooks"), allow_private_source: src("allowPrivateWebhooks", "allowPrivateWebhooks") },
      siem: { url: sv, secret_set: !!settings.raw(SECRET_KEY), secret_unreadable: secretUnreadable(), effective: !!cfg.siem, source: src("siem", "siem") },
    };
  }
  const secretUnreadable = () => !!settings.raw(SECRET_KEY) && !siemSecret();
  /** Enregistre un changement partiel ; retourne la liste des clés modifiées (jamais de valeur). Champ de secret vide = inchangé. */
  function save(body) {
    const b = body && typeof body === "object" ? body : {};
    const bad = () => new U.HttpError(400, "err.integ_invalid");
    const changed = [];
    const bool = (o, k, key) => { if (o === undefined || o[k] === undefined) return; if (typeof o[k] !== "boolean") throw bad(); if (settings.get(key) !== o[k]) { settings.set(key, o[k]); changed.push(key); } };
    if (b.mcp !== undefined && (!b.mcp || typeof b.mcp !== "object")) throw bad();
    if (b.webhooks !== undefined && (!b.webhooks || typeof b.webhooks !== "object")) throw bad();
    if (b.siem !== undefined && (!b.siem || typeof b.siem !== "object")) throw bad();
    bool(b.mcp, "enabled", "mcp_enabled");
    bool(b.webhooks, "enabled", "webhooks_enabled");
    bool(b.webhooks, "allow_private", "webhooks_allow_private");
    if (b.siem) {
      if (b.siem.url !== undefined) {
        if (typeof b.siem.url !== "string") throw bad();
        const url = b.siem.url.trim();
        if (!require("./settings").VALIDATE.siem_url(url)) throw new U.HttpError(400, "err.integ_siem_url");
        if (url !== settings.get("siem_url")) { settings.set("siem_url", url); changed.push("siem_url"); }
      }
      if (b.siem.secret !== undefined && typeof b.siem.secret !== "string") throw bad();
      if (b.siem.secret) {
        if (b.siem.secret.length > 200) throw bad();
        settings.put(SECRET_KEY, U.encrypt(cfg.secret, b.siem.secret)); changed.push("siem_secret");
      } else if (b.siem.clear_secret === true && settings.raw(SECRET_KEY)) { settings.del(SECRET_KEY); changed.push("siem_secret"); }
    }
    return changed;
  }
  return { view, save, secretUnreadable };
}
module.exports = { make };
