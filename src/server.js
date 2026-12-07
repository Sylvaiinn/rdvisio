"use strict";
const { build } = require("./app");
const app = build();
app.start().then((port) => {
  process.stdout.write(JSON.stringify({ type: "start", ts: new Date().toISOString(), port, public_url: app.cfg.publicUrl, db: app.cfg.dbFile, smtp: !!app.cfg.smtp, sso: app.sso.publicProviders().map((p) => p.id), mcp: app.cfg.mcp }) + "\n");
  app.audit.log({ actorType: "system" }, "system.start", {}, { version: require("../package.json").version });
  app.audit.purge();
  app.rgpd.purge();
  app.mail.reminders();
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => app.stop().then(() => process.exit(0)));
