"use strict";
// Serveur MCP (JSON-RPC 2.0 sans état, HTTP) : un assistant IA gère l'agenda avec un jeton à portées.
const U = require("./util");
const { num } = require("./db");

const day = { type: "string", description: "Date AAAA-MM-JJ dans le fuseau de l'établissement" };
const ms = { type: "integer", description: "Instant en millisecondes Unix (UTC)" };
const TOOLS = [
  { name: "list_services", scope: "read", description: "Liste les services réservables (durée, prix, lieu, capacité ; acompte et présence d'un lien de paiement externe).", input: { type: "object", properties: {} }, ro: true },
  { name: "list_resources", scope: "read", description: "Liste les ressources (personnes, salles, matériel) et leurs horaires.", input: { type: "object", properties: {} }, ro: true },
  { name: "find_slots", scope: "read", description: "Cherche les créneaux libres d'un service sur une période.", input: { type: "object", required: ["serviceId"], properties: { serviceId: { type: "integer" }, from: day, days: { type: "integer", minimum: 1, maximum: 31 }, seats: { type: "integer", minimum: 1 } } }, ro: true },
  { name: "list_bookings", scope: "read", description: "Liste les rendez-vous (filtres : période, statut dont pending_payment = en attente de paiement, service, recherche texte). Champs paid_at et payment_expires_at en lecture.", input: { type: "object", properties: { from: ms, to: ms, status: { type: "string", enum: ["confirmed", "pending_payment", "done", "noshow", "cancelled"] }, serviceId: { type: "integer" }, q: { type: "string" }, limit: { type: "integer", maximum: 200 } } }, ro: true },
  { name: "get_booking", scope: "read", description: "Lit un rendez-vous par identifiant.", input: { type: "object", required: ["id"], properties: { id: { type: "integer" } } }, ro: true },
  { name: "stats", scope: "read", description: "Statistiques sur une période : volumes, absences, répartition par jour et par heure.", input: { type: "object", properties: { from: ms, to: ms } }, ro: true },
  { name: "create_booking", scope: "write", description: "Crée un rendez-vous. Par défaut aucun e-mail n'est envoyé au client (notify=false).", input: { type: "object", required: ["serviceId", "start", "name", "email"], properties: { serviceId: { type: "integer" }, start: ms, name: { type: "string" }, email: { type: "string" }, phone: { type: "string" }, notes: { type: "string" }, seats: { type: "integer", minimum: 1, description: "Nombre de places (défaut 1, limité par max_seats du service)" }, resourceId: { type: "integer" }, resource: { type: "integer", description: "Agenda choisi par le client (services avec choix du prestataire : refusé s'il n'est pas proposé ; jamais d'attribution à un autre agenda)" }, force: { type: "boolean", description: "Ignorer délais et horaires d'ouverture (jamais les conflits)" }, notify: { type: "boolean" } } } },
  { name: "move_booking", scope: "write", description: "Déplace un rendez-vous vers un autre créneau. Aucun e-mail par défaut.", input: { type: "object", required: ["id", "start"], properties: { id: { type: "integer" }, start: ms, force: { type: "boolean" }, notify: { type: "boolean" } } } },
  { name: "cancel_booking", scope: "write", destructive: true, description: "Annule un rendez-vous (irréversible côté client). Aucun e-mail par défaut ; demander confirmation avant notify=true.", input: { type: "object", required: ["id"], properties: { id: { type: "integer" }, reason: { type: "string" }, notify: { type: "boolean" } } } },
  { name: "set_booking_status", scope: "write", description: "Marque un rendez-vous comme terminé (done) ou absent (noshow).", input: { type: "object", required: ["id", "status"], properties: { id: { type: "integer" }, status: { type: "string", enum: ["confirmed", "done", "noshow"] } } } },
  { name: "block_period", scope: "write", description: "Bloque une plage (congé, indisponibilité). Signale les rendez-vous déjà présents sur cette plage.", input: { type: "object", required: ["start", "end"], properties: { start: ms, end: ms, reason: { type: "string" }, resourceId: { type: "integer" } } } },
];

function make(app) {
  const { db, settings, slots, bookings, audit, auth } = app;
  const seen = new Map();

  function guardService(token, serviceId) {
    if (token.serviceIds && !token.serviceIds.includes(+serviceId)) throw new U.HttpError(404, "Service introuvable.");
  }
  function getBooking(token, id) {
    const b = bookings.getById(+id);
    if (!b || (token.serviceIds && !token.serviceIds.includes(b.service.id))) throw new U.HttpError(404, "Rendez-vous introuvable.");
    return b;
  }
  const impl = {
    list_services: (a, c) => db.prepare("SELECT id,slug,name,description,duration_min,price_cents,currency,location,visio_mode,capacity,max_seats,require_all_resources,client_choice,deposit_cents,(payment_url<>'') AS has_payment_link,active FROM services ORDER BY position,id").all().filter((s) => !c.token.serviceIds || c.token.serviceIds.includes(s.id)),
    list_resources: (a, c) => {
      const all = db.prepare("SELECT id,name,kind,active FROM resources ORDER BY position,id").all();
      if (!c.token.serviceIds) return all;
      // jeton limité à des services : seulement les agendas qui servent ces services
      const ids = new Set();
      for (const sid of c.token.serviceIds) { const sv = db.prepare("SELECT * FROM services WHERE id=?").get(sid); if (sv) for (const r of slots.resourcesFor(sv)) ids.add(r.id); }
      return all.filter((r) => ids.has(r.id));
    },
    find_slots: (a, c) => {
      guardService(c.token, a.serviceId);
      const s = db.prepare("SELECT * FROM services WHERE id=? AND active=1").get(+a.serviceId); if (!s) throw new U.HttpError(404, "Service introuvable.");
      const from = a.from || U.dateStr(U.localParts(Date.now(), settings.get("tz")));
      return { tz: settings.get("tz"), slots: slots.getSlots(s, from, Math.min(+a.days || 7, 31), { seats: a.seats }).map((x) => ({ start: x.start, end: x.end, iso: new Date(x.start).toISOString(), spots: x.spots })) };
    },
    list_bookings: (a, c) => bookings.list({ ...a, limit: Math.min(+a.limit || 50, 200) }, c.token.serviceIds),
    get_booking: (a, c) => getBooking(c.token, a.id),
    stats: (a, c) => bookings.stats(+a.from || Date.now() - 30 * 864e5, +a.to || Date.now(), c.token.serviceIds),
    create_booking: (a, c, ctx) => {
      guardService(c.token, a.serviceId);
      // liste blanche des champs : l'appelant ne fournit jamais l'objet « service »
      const input = { serviceId: a.serviceId, start: a.start, name: a.name, email: a.email, phone: a.phone, notes: a.notes, seats: a.seats, answers: a.answers, provider: a.resource, resourceId: a.resourceId, lang: a.lang, clientTz: a.clientTz };
      return bookings.create(ctx, input, { source: "mcp", force: !!a.force, notify: a.notify === true, allowedServices: c.token.serviceIds }).booking;
    },
    move_booking: (a, c, ctx) => { getBooking(c.token, a.id); return bookings.move(ctx, +a.id, a.start, { force: !!a.force, notify: a.notify === true }); },
    cancel_booking: (a, c, ctx) => { getBooking(c.token, a.id); return bookings.cancel(ctx, +a.id, a.reason || "", { notify: a.notify === true }); },
    set_booking_status: (a, c, ctx) => { getBooking(c.token, a.id); return bookings.setStatus(ctx, +a.id, a.status); },
    block_period: (a, c, ctx) => {
      if (c.token.serviceIds) throw new U.HttpError(403, "Un jeton limité à des services ne peut pas bloquer l'agenda.");
      const s = Math.floor(+a.start), e = Math.floor(+a.end);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) throw new U.HttpError(400, "Période invalide.");
      const rid = a.resourceId ? +a.resourceId : null;
      if (rid !== null && (!Number.isInteger(rid) || !db.prepare("SELECT 1 FROM resources WHERE id=?").get(rid))) throw new U.HttpError(400, "Agenda introuvable.");
      const r = db.prepare("INSERT INTO exceptions(resource_id,start_ts,end_ts,reason) VALUES(?,?,?,?)").run(rid, s, e, U.clean(a.reason || "", 200));
      audit.log(ctx, "exception.created", { type: "exception", id: num(r.lastInsertRowid) }, { start: s, end: e, via: "mcp" });
      return { id: num(r.lastInsertRowid), conflicting_bookings: bookings.list({ from: s - 864e5, to: e, status: "confirmed" }).filter((b) => b.start < e && b.end > s && (!rid || b.resource_id === rid || (b.resource_ids || []).includes(rid))).map((b) => ({ id: b.id, ref: b.ref, start: b.start, name: b.name })) };
    },
  };

  const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
  const err = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

  async function handle(c, msg) {
    const { id, method, params } = msg;
    if (id === undefined) return null; // notification
    switch (method) {
      case "initialize":
        return ok(id, { protocolVersion: (params && params.protocolVersion) || "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "rdvisio", version: require("../package.json").version }, instructions: "Gestion d'un agenda de rendez-vous. Les dates sont en millisecondes Unix UTC ; `find_slots` renvoie aussi un champ iso. N'envoyez jamais un message à un client (notify=true) sans confirmation explicite de l'utilisateur." });
      case "ping": return ok(id, {});
      case "tools/list": return ok(id, { tools: TOOLS.filter((t) => auth.can(c, t.scope === "read" ? "bookings:read" : "bookings:write")).map((t) => ({ name: t.name, description: t.description, inputSchema: t.input, annotations: { readOnlyHint: !!t.ro, destructiveHint: !!t.destructive, idempotentHint: !!t.ro, openWorldHint: false } })) });
      case "tools/call": {
        const t = TOOLS.find((x) => x.name === (params || {}).name);
        if (!t) return err(id, -32602, "Outil inconnu.");
        if (!auth.can(c, t.scope === "read" ? "bookings:read" : "bookings:write")) return ok(id, { isError: true, content: [{ type: "text", text: "Portée insuffisante pour cet outil." }] });
        const ctx = auth.actor(c);
        try {
          const out = impl[t.name]((params.arguments || {}), c, ctx);
          if (t.scope === "read") {
            const k = c.token.id + ":" + t.name;
            if (!seen.has(k) || Date.now() - seen.get(k) > 300000) { seen.set(k, Date.now()); audit.log(ctx, "mcp.read", { type: "tool", id: t.name }); }
          }
          return ok(id, { content: [{ type: "text", text: JSON.stringify(out) }] });
        } catch (e) {
          if (!(e instanceof U.HttpError)) process.stderr.write(JSON.stringify({ type: "mcp_error", tool: t.name, error: String(e.stack || e) }) + "\n");
          return ok(id, { isError: true, content: [{ type: "text", text: e instanceof U.HttpError ? e.message : "Erreur interne." }] });
        }
      }
      default: return err(id, -32601, "Méthode inconnue.");
    }
  }

  function register(router) {
    router.post("/mcp", async (c) => {
      if (!app.cfg.mcp) throw new U.HttpError(404, "Introuvable.");
      if (!/^Bearer /i.test(c.headers.authorization || "")) { c.setHeaders["www-authenticate"] = 'Bearer realm="rdv"'; throw new U.HttpError(401, "Jeton d'API requis (Authorization: Bearer)."); }
      // un navigateur envoie toujours Origin : une page étrangère (ou un DNS rebinding) n'atteint pas le MCP ; les clients non navigateur n'en envoient pas
      if (c.headers.origin && !auth.sameOrigin(c)) throw new U.HttpError(403, "Origine refusée.");
      auth.resolve(c);
      if (!c.token) throw new U.HttpError(401, "Jeton invalide.");
      if (!app.limiter.hit("mcp:" + c.token.id, 300, 60000)) throw new U.HttpError(429, "Trop de requêtes.");
      const body = c.body;
      if (Array.isArray(body)) { const out = (await Promise.all(body.map((m) => handle(c, m)))).filter(Boolean); return out.length ? c.json(200, out) : c.text(202, ""); }
      if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") return c.json(400, err(null, -32600, "Requête JSON-RPC invalide."));
      const r = await handle(c, body);
      if (!r) return c.text(202, "");
      c.json(200, r);
    });
    router.get("/mcp", () => { throw new U.HttpError(405, "POST uniquement."); });
  }
  return { register, TOOLS };
}
module.exports = { make };
