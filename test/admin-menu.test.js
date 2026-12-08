"use strict";
// Le front n'a pas de DOM de test : on évalue la table des pages et la structure du menu dans un bac à sable.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../public/admin.js"), "utf8");
const grab = (re) => { const m = src.match(re); assert.ok(m, "bloc introuvable : " + re); return m[0]; };
const pagesSrc = grab(/const PAGES = \[[\s\S]*?\n\];/);
const menuSrc = grab(/const MENU = \[[\s\S]*?\n\];/);
const fns = [...pagesSrc.matchAll(/\[\"\w+\", \"[^\"]*\", (\w+),/g)].map((m) => m[1]);
const stubs = [...new Set(fns)].map((f) => `const ${f} = () => {};`).join("\n");
const { PAGES, MENU } = new Function(`${stubs}\n${pagesSrc}\n${menuSrc}\nreturn { PAGES, MENU };`)();

const OLD = ["dashboard", "agenda", "bookings", "waitlist", "services", "resources", "payment", "waitcfg", "ops", "settings", "email", "mailtpl", "sms", "access", "team", "integrations", "audit", "privacy", "about", "account"];

test("toutes les anciennes routes existent encore", () => {
  for (const id of OLD) assert.ok(PAGES.some((p) => p[0] === id), id);
  assert.strictEqual(PAGES.length, OLD.length);
});

test("le menu référence des pages existantes, une seule fois chacune", () => {
  const seen = [];
  for (const g of MENU) for (const id of g.tabs || g.items) { assert.ok(PAGES.some((p) => p[0] === id), id); seen.push(id); }
  assert.strictEqual(new Set(seen).size, seen.length);
  assert.deepStrictEqual([...seen, "account"].sort(), [...OLD].sort());
});

test("groupes attendus et rôle Équipe limité à Activité et Mon compte", () => {
  assert.deepStrictEqual(MENU.map((g) => g.label), ["Activité", "Offre", "Communication", "Apparence", "Accès et équipe", "Données et sécurité", "Système"]);
  assert.deepStrictEqual(MENU.find((g) => g.id === "comm").tabs, ["email", "mailtpl", "sms"]);
  const staff = PAGES.filter((p) => !p[3]).map((p) => p[0]).sort();
  assert.deepStrictEqual(staff, ["account", "agenda", "bookings", "dashboard", "waitlist"]);
  assert.ok(MENU[0].flat && MENU[0].items.every((id) => staff.includes(id)));
  for (const g of MENU.slice(1)) assert.ok((g.tabs || g.items).every((id) => !staff.includes(id)));
});
