"use strict";
// Assemblage de l'application (utilisable par le serveur, la CLI et les tests).
const { load } = require("./config");
const dbm = require("./db");
const { createRouter, createApp, limiter } = require("./http");

function build(overrides = {}) {
  const cfg = { ...load(), ...overrides };
  const db = dbm.open(cfg.dbFile);
  const app = { cfg, db, limiter: limiter(), hooks: null };
  app.settings = require("./settings").make(db);
  app.integrations = require("./integrations").make(app, overrides); // cfg.mcp / webhooks / allowPrivateWebhooks / siem : variable d'environnement > réglage
  app.hooks = require("./hooks").make(app);
  app.audit = require("./audit").make(db, cfg, { onEvent: (ev) => app.hooks.siem(ev) });
  app.L = require("./lctx").make(app.settings);
  app.slots = require("./slots").make(db, app.settings);
  app.closures = app.slots.closures;
  app.busy = require("./busy").make(app);
  app.sms = require("./sms").make(app);
  app.brand = require("./brand").make(app);
  app.provider = require("./provider").make(app);
  app.mail = require("./mail").make(app);
  app.bookings = require("./bookings").make(app);
  app.waitlist = require("./waitlist").make(app);
  app.payment = require("./payment").make(app);
  app.rgpd = require("./rgpd").make(app);
  app.auth = require("./auth").make(app);
  app.update = require("./update").make(app);
  app.sso = require("./sso").make(app);
  app.secrets = require("./secrets").make(app);
  const router = createRouter();
  require("./routes-public").register(app, router);
  app.payment.register(router);
  require("./routes-admin").register(app, router);
  app.brand.register(router);
  app.provider.register(router);
  require("./busy").register(app, router);
  app.mcp = require("./mcp").make(app);
  app.mcp.register(router);
  app.server = createApp(app, router);

  const timers = [];
  app.start = () => new Promise((res) => {
    const every = (ms, fn) => { const t = setInterval(() => { Promise.resolve().then(fn).catch((e) => process.stderr.write(JSON.stringify({ type: "job_error", error: String(e.message) }) + "\n")); }, ms); t.unref(); timers.push(t); };
    every(15000, () => app.mail.flush());
    every(60000, () => app.mail.reminders());
    every(60000, () => { app.payment.sweep(); app.waitlist.sweep(); }); // paiements expirés d'abord : leurs créneaux libérés peuvent être proposés dans la foulée
    every(20000, () => app.hooks.deliver());
    every(20000, () => app.sms.deliver());
    every(60000, () => app.busy.tick());
    every(3600000, () => { app.audit.purge(); app.mail.purge(); app.hooks.purge(); app.sms.purge(); app.limiter.gc(); });
    every(86400000, () => app.rgpd.purge());
    if (cfg.backupAuto) {
      // sauvegarde au démarrage si la dernière a plus de 24 h, puis contrôle toutes les heures (un redémarrage fréquent ne repousse plus la sauvegarde)
      const B = require("./backup");
      if (!cfg.backupKey) process.stderr.write(JSON.stringify({ type: "backup_warning", message: "BACKUP_KEY non défini : les sauvegardes automatiques sont écrites en clair et sans le secret applicatif (.secret / APP_SECRET, à conserver séparément)" }) + "\n");
      const due = () => { const f = B.backupIfDue(app); if (f) process.stdout.write(JSON.stringify({ type: "backup", ts: new Date().toISOString(), file: require("node:path").basename(f) }) + "\n"); };
      every(3600000, due);
      setImmediate(() => { try { due(); } catch (e) { process.stderr.write(JSON.stringify({ type: "job_error", error: String(e.message) }) + "\n"); } });
    }
    app.server.listen(cfg.port, cfg.host, () => res(app.server.address().port));
  });
  app.stop = () => new Promise((res) => { timers.forEach(clearInterval); app.server.close(() => { try { db.close(); } catch {} res(); }); app.server.closeAllConnections && app.server.closeAllConnections(); });
  return app;
}
module.exports = { build };
