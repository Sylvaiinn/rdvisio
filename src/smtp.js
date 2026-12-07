"use strict";
// Client SMTP minimal : SMTPS (465), STARTTLS (587) ou clair (réseau de confiance), AUTH PLAIN/LOGIN.
const net = require("node:net");
const tls = require("node:tls");

/** smtps://u:p@h:465 | smtp://u:p@h:587?starttls=0  ->  { host, port, secure: "tls"|"starttls"|"none", user, pass } */
function parseUrl(url) {
  const u = new URL(url);
  const tlsMode = u.protocol === "smtps:";
  return { host: u.hostname, port: +u.port || (tlsMode ? 465 : 587), secure: tlsMode ? "tls" : u.searchParams.get("starttls") === "0" ? "none" : "starttls", user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) };
}
function connect(c) {
  return new Promise((res, rej) => {
    const opts = { host: c.host, port: c.port, servername: c.host };
    const s = c.secure === "tls" ? tls.connect(opts, () => res(s)) : net.connect(opts, () => res(s));
    s.setTimeout(20000, () => s.destroy(new Error("SMTP : délai dépassé")));
    s.once("error", rej);
  });
}
function reader(sock) {
  let buf = "", waiters = [];
  const onData = (d) => { buf += d.toString("utf8"); flush(); };
  function flush() {
    while (waiters.length) {
      const lines = buf.split("\r\n");
      if (lines.length < 2) return;
      let i = 0, found = -1;
      for (; i < lines.length - 1; i++) if (/^\d{3} /.test(lines[i])) { found = i; break; }
      if (found < 0) return;
      const reply = lines.slice(0, found + 1);
      buf = lines.slice(found + 1).join("\r\n");
      waiters.shift().res({ code: +reply[found].slice(0, 3), text: reply.join("\n") });
    }
  }
  sock.on("data", onData);
  sock.on("close", () => { for (const w of waiters) w.rej(new Error("SMTP : connexion fermée")); waiters = []; });
  sock.on("error", (e) => { for (const w of waiters) w.rej(e); waiters = []; });
  return { read: () => new Promise((res, rej) => { waiters.push({ res, rej }); flush(); }), detach: () => sock.off("data", onData) };
}

const enc = (s) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`;
function buildMessage({ from, to, subject, body, ics, host }) {
  const id = `<${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}@${host}>`;
  const b = "rdv" + Math.random().toString(36).slice(2);
  const wrap = (s) => Buffer.from(s, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  const h = [`From: ${from}`, `To: ${to}`, `Subject: ${enc(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`, "MIME-Version: 1.0", "Auto-Submitted: auto-generated"];
  if (!ics) return [...h, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(body)].join("\r\n");
  const method = (/^METHOD:([A-Z-]+)\r?$/m.exec(ics) || [null, "PUBLISH"])[1];
  return [...h, `Content-Type: multipart/mixed; boundary="${b}"`, "", `--${b}`, "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(body),
    `--${b}`, `Content-Type: text/calendar; charset=utf-8; method=${method}; name="rendez-vous.ics"`, 'Content-Disposition: attachment; filename="rendez-vous.ics"', "Content-Transfer-Encoding: base64", "", wrap(ics), `--${b}--`, ""].join("\r\n");
}

async function send(c, msg) {
  const from = c.from || (c.user && c.user.includes("@") ? c.user : "noreply@localhost");
  const fromAddr = (/<([^>]+)>/.exec(from) || [null, from])[1];
  let sock = await connect(c), rd = reader(sock);
  const cmd = async (line, ok) => {
    if (line !== null) sock.write(line + "\r\n");
    const r = await rd.read();
    if (ok && !ok.includes(r.code)) throw new Error(`SMTP ${r.code} : ${r.text.split("\n").pop().slice(0, 160)}`);
    return r;
  };
  try {
    await cmd(null, [220]);
    let r = await cmd("EHLO rdv.local", [250]);
    if (c.secure === "starttls") {
      if (!/STARTTLS/i.test(r.text)) throw new Error("SMTP : le serveur n'annonce pas STARTTLS");
      await cmd("STARTTLS", [220]);
      rd.detach();
      sock = tls.connect({ socket: sock, servername: c.host });
      await new Promise((res, rej) => { sock.once("secureConnect", res); sock.once("error", rej); });
      rd = reader(sock);
      r = await cmd("EHLO rdv.local", [250]);
    }
    if (c.user) {
      if (/AUTH[^\n]*PLAIN/i.test(r.text) || !/AUTH/i.test(r.text)) await cmd("AUTH PLAIN " + Buffer.from(`\0${c.user}\0${c.pass}`).toString("base64"), [235]);
      else {
        await cmd("AUTH LOGIN", [334]);
        await cmd(Buffer.from(c.user).toString("base64"), [334]);
        await cmd(Buffer.from(c.pass).toString("base64"), [235]);
      }
    }
    await cmd(`MAIL FROM:<${fromAddr}>`, [250]);
    await cmd(`RCPT TO:<${msg.to}>`, [250, 251]);
    await cmd("DATA", [354]);
    const data = buildMessage({ ...msg, from, host: c.host }).replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    await cmd(data + "\r\n.", [250]);
    await cmd("QUIT", null).catch(() => {});
  } finally { sock.destroy(); }
}
module.exports = { send, buildMessage, parseUrl };
