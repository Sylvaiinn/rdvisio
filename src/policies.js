"use strict";
// Politiques propres à un service. Une valeur vide (NULL) retombe sur le réglage global.
const U = require("./util");

/** Délai d'annulation / report côté client, en heures (0 = aucune limite). */
function cancelLimitHours(service, settings) {
  return service && service.cancel_limit_hours != null ? service.cancel_limit_hours : settings.get("cancel_limit_hours");
}
/** Délais de rappel en heures avant le rendez-vous. */
function reminderHours(service, settings) {
  const own = parseReminders(service && service.reminder_hours);
  return own || settings.get("reminders");
}
/** Délai minimal de prévenance, en minutes : le service (en heures) s'il est renseigné, sinon son délai minimal historique. */
function noticeMin(service) {
  return service.min_notice_hours != null ? service.min_notice_hours * 60 : service.min_notice_min;
}
function parseReminders(v) {
  if (v == null || v === "") return null;
  try { const a = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(a) && a.length ? a : null; } catch { return null; }
}

const optInt = (v, lo, hi, label) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new U.HttpError(400, `${label} invalide (${lo} à ${hi} heures, ou vide).`);
  return n;
};
/** Valide les trois champs du service ; retourne l'objet des colonnes à écrire (uniquement celles présentes). */
function validateServicePolicies(b) {
  const o = {};
  if (b.cancel_limit_hours !== undefined) o.cancel_limit_hours = optInt(b.cancel_limit_hours, 0, 720, "Délai d'annulation");
  if (b.min_notice_hours !== undefined) o.min_notice_hours = optInt(b.min_notice_hours, 0, 720, "Délai de prévenance");
  if (b.reminder_hours !== undefined) {
    let a = b.reminder_hours;
    if (typeof a === "string") a = a.trim() === "" ? [] : a.split(/[,\s;]+/).map(Number);
    if (a === null) a = [];
    if (!Array.isArray(a) || a.length > 4 || !a.every((x) => Number.isInteger(x) && x > 0 && x <= 720)) throw new U.HttpError(400, "Rappels invalides : 4 délais au plus, entiers de 1 à 720 heures.");
    o.reminder_hours = a.length ? JSON.stringify([...new Set(a)].sort((x, y) => y - x)) : null;
  }
  return o;
}
module.exports = { cancelLimitHours, reminderHours, noticeMin, parseReminders, validateServicePolicies };
