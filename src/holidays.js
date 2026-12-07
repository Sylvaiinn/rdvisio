"use strict";
// Jours fériés calculés par règles (aucune table annuelle, aucun appel externe).
// Chaque férié a un identifiant stable (`id`) utilisé pour le réactiver (rouvrir) individuellement.
// Dates en AAAA-MM-JJ (calendrier civil, sans fuseau). Voir docs-notes/feat-policies.md pour les périmètres.

const pad = (n) => String(n).padStart(2, "0");
const ds = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const fromUtc = (dt) => ds(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
const wdOf = (y, m, d) => utc(y, m, d).getUTCDay(); // 0 = dimanche
const shift = (y, m, d, n) => fromUtc(new Date(Date.UTC(y, m - 1, d + n)));

/** Dimanche de Pâques (grégorien) — algorithme de Meeus/Jones/Butcher. Retourne { m, d }. */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return { m: month, d: day };
}
const easterPlus = (y, n) => { const e = easter(y); return shift(y, e.m, e.d, n); };
/** n-ième `wd` (0 = dim.) du mois ; n = -1 pour le dernier. */
function nthWeekday(y, m, wd, n) {
  if (n > 0) { const first = wdOf(y, m, 1); return ds(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7); }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), lw = wdOf(y, m, last);
  return ds(y, m, last - ((lw - wd + 7) % 7));
}
/** Dernier `wd` strictement avant le jour donné. */
function weekdayBefore(y, m, d, wd) { const w = wdOf(y, m, d); const back = ((w - wd + 7) % 7) || 7; return shift(y, m, d, -back); }

const fx = (id, name, m, d) => (y) => ({ id, name, date: ds(y, m, d) });
const ea = (id, name, n) => (y) => ({ id, name, date: easterPlus(y, n) });
const nth = (id, name, m, wd, n) => (y) => ({ id, name, date: nthWeekday(y, m, wd, n) });

const R = {
  newYear: fx("new-year", "Jour de l'An", 1, 1),
  goodFriday: ea("good-friday", "Vendredi saint", -2),
  easterSunday: ea("easter", "Dimanche de Pâques", 0),
  easterMonday: ea("easter-monday", "Lundi de Pâques", 1),
  labourDay: fx("labour-day", "Fête du Travail", 5, 1),
  ascension: ea("ascension", "Ascension", 39),
  whitMonday: ea("whit-monday", "Lundi de Pentecôte", 50),
  corpusChristi: ea("corpus-christi", "Fête-Dieu", 60),
  assumption: fx("assumption", "Assomption", 8, 15),
  allSaints: fx("all-saints", "Toussaint", 11, 1),
  christmas: fx("christmas", "Noël", 12, 25),
  boxing: fx("boxing-day", "Lendemain de Noël", 12, 26),
  epiphany: fx("epiphany", "Épiphanie", 1, 6),
};

/** Date « observée » US : samedi → vendredi, dimanche → lundi. */
const usObserved = (id, name, m, d) => (y) => {
  const w = wdOf(y, m, d);
  return { id, name, date: w === 6 ? shift(y, m, d, -1) : w === 0 ? shift(y, m, d, 1) : ds(y, m, d) };
};
/** Report britannique « bank holiday » : week-end → lundi suivant (cas Noël/Boxing Day géré à part). */
const ukSub = (id, name, m, d) => (y) => {
  const w = wdOf(y, m, d);
  return { id, name, date: w === 6 ? shift(y, m, d, 2) : w === 0 ? shift(y, m, d, 1) : ds(y, m, d) };
};
const ukChristmas = (y) => { const w = wdOf(y, 12, 25); return { id: "christmas", name: "Noël", date: w === 6 ? ds(y, 12, 27) : w === 0 ? ds(y, 12, 27) : ds(y, 12, 25) }; };
const ukBoxing = (y) => { const w = wdOf(y, 12, 26); // 26 samedi → lundi 28 ; 26 dimanche → mardi 28
  return { id: "boxing-day", name: "Lendemain de Noël (Boxing Day)", date: w === 6 || w === 0 ? ds(y, 12, 28) : ds(y, 12, 26) }; };

const COUNTRIES = {
  FR: { name: "France", rules: [R.newYear, R.easterMonday, R.labourDay, fx("victory-1945", "Victoire 1945", 5, 8), R.ascension, R.whitMonday, fx("national-day", "Fête nationale", 7, 14), R.assumption, R.allSaints, fx("armistice", "Armistice 1918", 11, 11), R.christmas] },
  BE: { name: "Belgique", rules: [R.newYear, R.easterMonday, R.labourDay, R.ascension, R.whitMonday, fx("national-day", "Fête nationale", 7, 21), R.assumption, R.allSaints, fx("armistice", "Armistice 1918", 11, 11), R.christmas] },
  CH: { name: "Suisse (jours fériés fédéraux et communs ; variables selon les cantons)", rules: [R.newYear, R.goodFriday, R.easterMonday, R.ascension, R.whitMonday, fx("national-day", "Fête nationale suisse", 8, 1), R.christmas] },
  "CA-QC": { name: "Canada — Québec", rules: [R.newYear, R.goodFriday,
    (y) => ({ id: "patriots-day", name: "Journée nationale des patriotes", date: weekdayBefore(y, 5, 25, 1) }),
    fx("fete-nationale-qc", "Fête nationale du Québec", 6, 24),
    (y) => ({ id: "canada-day", name: "Fête du Canada", date: wdOf(y, 7, 1) === 0 ? ds(y, 7, 2) : ds(y, 7, 1) }),
    nth("labour-day", "Fête du Travail", 9, 1, 1), nth("thanksgiving-ca", "Action de grâce", 10, 1, 2), R.christmas] },
  DE: { name: "Allemagne (jours fériés fédéraux ; variables selon les Länder)", rules: [R.newYear, R.goodFriday, R.easterMonday, R.labourDay, R.ascension, R.whitMonday, fx("unity-day", "Jour de l'Unité allemande", 10, 3), R.christmas, R.boxing] },
  ES: { name: "Espagne (jours fériés nationaux ; variables selon les communautés)", rules: [R.newYear, R.epiphany, R.goodFriday, R.labourDay, R.assumption, fx("hispanidad", "Fête nationale d'Espagne", 10, 12), R.allSaints, fx("constitution", "Jour de la Constitution", 12, 6), fx("immaculate", "Immaculée Conception", 12, 8), R.christmas] },
  IT: { name: "Italie", rules: [R.newYear, R.epiphany, R.easterSunday, R.easterMonday, fx("liberation", "Fête de la Libération", 4, 25), R.labourDay, fx("republic", "Fête de la République", 6, 2), R.assumption, R.allSaints, fx("immaculate", "Immaculée Conception", 12, 8), R.christmas, fx("st-stephen", "Saint-Étienne", 12, 26)] },
  LU: { name: "Luxembourg", rules: [R.newYear, R.easterMonday, R.labourDay, fx("europe-day", "Journée de l'Europe", 5, 9), R.ascension, R.whitMonday, fx("national-day", "Fête nationale", 6, 23), R.assumption, R.allSaints, R.christmas, R.boxing] },
  PT: { name: "Portugal", rules: [R.newYear, R.goodFriday, R.easterSunday, fx("freedom-day", "Jour de la Liberté", 4, 25), R.labourDay, R.corpusChristi, fx("portugal-day", "Jour du Portugal", 6, 10), R.assumption, fx("republic-day", "Proclamation de la République", 10, 5), R.allSaints, fx("restoration", "Restauration de l'indépendance", 12, 1), fx("immaculate", "Immaculée Conception", 12, 8), R.christmas] },
  GB: { name: "Royaume-Uni (Angleterre et pays de Galles)", rules: [ukSub("new-year", "Jour de l'An", 1, 1), R.goodFriday, R.easterMonday, nth("early-may", "Early May bank holiday", 5, 1, 1), nth("spring-bank", "Spring bank holiday", 5, 1, -1), nth("summer-bank", "Summer bank holiday", 8, 1, -1), ukChristmas, ukBoxing] },
  US: { name: "États-Unis (jours fériés fédéraux, dates observées)", rules: [usObserved("new-year", "Jour de l'An", 1, 1), nth("mlk", "Martin Luther King Jr. Day", 1, 1, 3), nth("presidents", "Presidents' Day", 2, 1, 3), nth("memorial", "Memorial Day", 5, 1, -1),
    (y) => (y >= 2021 ? usObserved("juneteenth", "Juneteenth", 6, 19)(y) : null), usObserved("independence", "Fête de l'Indépendance", 7, 4), nth("labor-day", "Labor Day", 9, 1, 1), nth("columbus", "Columbus Day", 10, 1, 2), usObserved("veterans", "Veterans Day", 11, 11), nth("thanksgiving", "Thanksgiving", 11, 4, 4), usObserved("christmas", "Noël", 12, 25)] },
};

const countries = () => Object.entries(COUNTRIES).map(([code, c]) => ({ code, name: c.name }));
const validCountry = (code) => Object.prototype.hasOwnProperty.call(COUNTRIES, code);

/** Fériés d'un pays pour une année civile, triés par date. Une date observée peut tomber dans l'année voisine (ex. US 1er janv. un samedi). */
function holidaysFor(code, year) {
  if (!validCountry(code)) return [];
  return COUNTRIES[code].rules.map((r) => r(year)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
}
/** Fériés dont la date tombe dans l'année civile `year` (inclut les reports de l'année suivante, ex. 31 déc. observé). */
function holidaysOnYear(code, year) {
  return [...holidaysFor(code, year), ...holidaysFor(code, year + 1)].filter((h) => h.date.startsWith(year + "-")).sort((a, b) => a.date.localeCompare(b.date));
}

module.exports = { easter, easterPlus, nthWeekday, countries, validCountry, holidaysFor, holidaysOnYear, COUNTRIES };
