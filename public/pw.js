"use strict";
/* Robustesse et génération de mots de passe. Logique pure, sans DOM : chargée par le navigateur (<script>) et par node (tests).
   Règle serveur (src/util.js passwordProblem) : 12 caractères minimum, lettres et chiffres. */
(function (root) {
  const COMMON = ["motdepasse", "password", "passw0rd", "azerty", "qwerty", "qwertz", "admin", "administrateur", "bonjour", "soleil", "doudou", "azertyuiop", "letmein", "welcome", "bienvenue", "iloveyou", "monkey", "dragon", "football", "master", "login", "secret", "changeme", "rdvisio", "123456", "000000", "111111", "abc123"];
  const SEQS = ["abcdefghijklmnopqrstuvwxyz", "azertyuiopqsdfghjklmwxcvbn", "qwertyuiopasdfghjklzxcvbnm", "0123456789"];

  const LABELS = ["Très faible", "Faible", "Moyen", "Bon", "Excellent"];
  const COLORS = ["var(--pw-0)", "var(--pw-1)", "var(--pw-2)", "var(--pw-3)", "var(--pw-4)"];

  function poolBits(pw) {
    let pool = 0;
    if (/[a-z]/.test(pw)) pool += 26;
    if (/[A-Z]/.test(pw)) pool += 26;
    if (/[0-9]/.test(pw)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
    return Math.log2(pool || 1);
  }

  // Estimation en bits, avec pénalités pour motifs évidents.
  function estimateBits(pw) {
    let s = pw.toLowerCase();
    let extra = 0;
    for (const w of COMMON) {
      let i;
      while ((i = s.indexOf(w)) !== -1) { s = s.slice(0, i) + s.slice(i + w.length); extra += 10; }
    }
    s = s.replace(/(?:19|20)\d\d/g, () => { extra += 7; return ""; });
    // suites (abc, 123, cba) de 3+ caractères : comptées comme un seul caractère + 2 bits
    s = s.replace(/[a-z0-9]{3,}/g, (run) => {
      let out = "", i = 0;
      while (i < run.length) {
        let n = 1;
        if (i + 1 < run.length) {
          const d = run.charCodeAt(i + 1) - run.charCodeAt(i);
          if (d === 1 || d === -1) { while (i + n < run.length && run.charCodeAt(i + n) - run.charCodeAt(i + n - 1) === d) n++; }
        }
        if (n >= 3) { out += run[i]; extra += 2; i += n; } else { out += run[i]; i++; }
      }
      return out;
    });
    for (const q of SEQS) for (let i = 0; i + 4 <= q.length; i++) { const p = q.slice(i, i + 4); let k; while ((k = s.indexOf(p)) !== -1) { s = s.slice(0, k) + p[0] + s.slice(k + 4); extra += 2; } }
    // répétitions : un caractère répété ou un bloc répété ne compte qu'une fois
    s = s.replace(/(.)\1+/g, "$1").replace(/(.{2,6})\1+/g, "$1");
    return s.length * poolBits(pw) + extra;
  }

  function pwStrength(pw) {
    pw = typeof pw === "string" ? pw : "";
    if (!pw) return { score: 0, label: "", color: COLORS[0], bits: 0 };
    const bits = estimateBits(pw);
    let score = bits < 28 ? 0 : bits < 45 ? 1 : bits < 62 ? 2 : bits < 80 ? 3 : 4;
    const ok = pw.length >= 12 && /[a-zA-Z]/.test(pw) && /[0-9]/.test(pw);
    if (!ok) score = Math.min(score, 1);
    if (pw.length < 8) score = Math.min(score, 0);
    return { score, label: LABELS[score], color: COLORS[score], bits: Math.round(bits) };
  }

  const LOWER = "abcdefghijkmnopqrstuvwxyz";   // sans l
  const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";    // sans I, O
  const DIGIT = "23456789";                    // sans 0, 1
  const SYMB = "!@#$%&*+-=?_";

  function getRandom() {
    const c = (typeof globalThis !== "undefined" && globalThis.crypto) || null;
    if (!c || !c.getRandomValues) throw new Error("crypto.getRandomValues indisponible");
    return c;
  }
  // Entier uniforme dans [0, n) par rejet (pas de biais modulo).
  function randInt(n) {
    const c = getRandom(), buf = new Uint32Array(1), lim = Math.floor(0x100000000 / n) * n;
    do { c.getRandomValues(buf); } while (buf[0] >= lim);
    return buf[0] % n;
  }
  const pick = (set) => set[randInt(set.length)];

  function generatePassword(len = 20) {
    len = Math.max(len, 12);
    const all = LOWER + UPPER + DIGIT + SYMB;
    const out = [pick(LOWER), pick(UPPER), pick(DIGIT), pick(SYMB)];
    while (out.length < len) out.push(pick(all));
    for (let i = out.length - 1; i > 0; i--) { const j = randInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out.join("");
  }

  const api = { pwStrength, generatePassword, randInt };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== "undefined" ? window : globalThis);
