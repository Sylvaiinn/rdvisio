"use strict";
// Administration (front) : contrôles statiques de structure (pas de DOM de test, zéro dépendance) et fonctions pures évaluées en bac à sable.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rd = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
const admin = rd("admin.js"), mail = rd("admin-mail.js"), sms = rd("admin-sms.js"), css = rd("app.css");
const grab = (src, re) => { const m = src.match(re); assert.ok(m, "bloc introuvable : " + re); return m[0]; };

// ---- mini DOM : suffisant pour field(), qui ne touche qu'à id, aria-describedby et à la structure
function makeEl(tag, props, kids) {
  const el = { tag, attrs: {}, kids: [], id: "", matches(sel) { return sel.split(",").includes(tag); }, querySelector(sel) { return find(this, sel.split(",").map((x) => x.replace(/:not\(.*?\)/, ""))); }, getAttribute(k) { return this.attrs[k] ?? null; }, setAttribute(k, v) { this.attrs[k] = String(v); } };
  for (const [k, v] of Object.entries(props || {})) { if (v == null || v === false) continue; if (k === "id") el.id = v; else el.attrs[k] = v; }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.kids.push(k);
  return el;
}
function find(el, sels) { for (const k of el.kids) { if (typeof k !== "object") continue; if (sels.includes(k.tag)) return k; const r = find(k, sels); if (r) return r; } return null; }
const h = (tag, props, ...kids) => makeEl(tag, props, kids);

const fieldSrc = [grab(admin, /let _uid = 0;\nconst uid = [^\n]*\n/), grab(admin, /const ctrlOf = [^\n]*\n/), grab(admin, /const field = \(label, input, hint\) => \{[\s\S]*?\n\};\n/)].join("\n");
const { field, uid } = new Function("h", `${fieldSrc}\nreturn { field, uid };`)(h);

test("field() : le label est lié au contrôle par for/id, l'aide par aria-describedby", () => {
  const i = h("input", { name: "a" });
  const f = field("Nom", i, "Aide");
  const [label, , hint] = f.kids;
  assert.strictEqual(label.tag, "label");
  assert.ok(i.id, "id généré");
  assert.strictEqual(label.attrs.for, i.id);
  assert.strictEqual(i.attrs["aria-describedby"], hint.id);
});

test("field() : contrôle imbriqué (mot de passe, description) et ids uniques", () => {
  const inner = h("textarea", {}), wrap = h("div", {}, h("div", {}, inner));
  const f1 = field("A", wrap), f2 = field("B", h("select", {}));
  assert.strictEqual(f1.kids[0].attrs.for, inner.id);
  assert.notStrictEqual(f1.kids[0].attrs.for, f2.kids[0].attrs.for);
  const c = h("input", { "aria-describedby": "cnt" }); field("C", c, "aide");
  assert.match(c.attrs["aria-describedby"], /^cnt .+-h$/, "l'aide s'ajoute à l'existant");
});

test("plus aucun <label> orphelin dans l'administration", () => {
  for (const [n, src] of [["admin.js", admin], ["admin-mail.js", mail], ["admin-sms.js", sms]]) {
    const bad = [...src.matchAll(/h\("label", \{\}/g)];
    assert.strictEqual(bad.length, 0, n + " : h(\"label\", {}…) sans for/imbrication");
  }
  // les labels restants ont un for ou entourent le contrôle (chk, cases à cocher)
  for (const m of admin.matchAll(/h\("label", \{([^}]*)\}/g)) assert.ok(/for:|style:/.test(m[1]), m[0]);
});

test("les champs hors field() ont un nom accessible", () => {
  assert.match(admin, /aria-label": `\$\{WD\[d\]\}, début de la plage/, "plages horaires");
  assert.match(admin, /aria-label": `Supprimer la plage/);
  assert.match(admin, /aria-label": `Question \$\{i \+ 1\}`/);
  assert.match(mail, /layoutSel\.setAttribute\("aria-label"/);
  assert.match(sms, /for: "sms-secret"/);
});

test("modal() : aria-labelledby, bouton Fermer nommé, type=button", () => {
  const m = grab(admin, /function modal\([\s\S]*?\n\}\n/);
  assert.match(m, /"aria-labelledby": hid/);
  assert.match(m, /h\("h2", \{ id: hid \}/);
  assert.match(m, /"aria-label": "Fermer la fenêtre : " \+ title/);
});

test("B3/M1 : la connexion ne passe plus par run() et affiche un role=alert", () => {
  assert.match(admin, /const run = [^\n]*e\.status === 401 && ME/, "401 = session expirée seulement si connecté");
  const a = grab(admin, /function authSubmit[\s\S]*?\n\}\n/);
  assert.doesNotMatch(a, /\brun\(/);
  assert.match(a, /target\.focus\(\)/);
  assert.match(a, /aria-invalid/);
  assert.ok((admin.match(/id: "login-err", role: "alert"/g) || []).length === 2, "connexion et rattachement");
  assert.doesNotMatch(grab(admin, /function loginScreen[\s\S]*?\n\}\n/), /\brun\(/);
});

test("M3 : la zone logo n'intercepte plus Entrée/Espace", () => {
  const l = grab(admin, /function logoBox[\s\S]*?\nasync function settingsPage/);
  assert.doesNotMatch(l, /keydown/);
  assert.doesNotMatch(l, /role: "button"/);
  assert.doesNotMatch(l, /tabindex/);
  assert.match(l, /role: "group", "aria-labelledby": lid/);
});

test("M5/M6 : agenda et actions de tableaux nommés", () => {
  assert.match(admin, /"aria-current": k === todayKey\(\) \? "date" : null/);
  assert.match(admin, /role: "group", "aria-label": dayLabel\(k\)/);
  assert.match(admin, /"aria-label": `\$\{fmtTime\(b\.start\)\} \$\{b\.name\}, \$\{b\.service\.name\}/);
  for (const re of [/"aria-label": "Modifier le service " \+ s\.name/, /"aria-label": "Modifier l'agenda " \+ r\.name/, /Détails du rendez-vous de \$\{b\.name\}/, /Modifier le compte de \$\{x\.name\}/, /"Révoquer le jeton " \+ t\.name/]) assert.match(admin, re);
  assert.ok((admin.match(/cap\("/g) || []).length >= 8, "captions des tableaux");
});

test("M4 : contrastInfo() avertit pour une marque peu lisible, pas pour la marque par défaut", () => {
  const src = [grab(admin, /function contrastInfo[\s\S]*?\n\}\n/), grab(admin, /const fr1 = [^\n]*\n/)].join("\n");
  const { contrastInfo, fr1 } = new Function(`${src}\nreturn { contrastInfo, fr1 };`)();
  const def = contrastInfo("#5b4cf5");
  assert.ok(def.ok && def.text === "clair" && def.textRatio > 5.4);
  const yellow = contrastInfo("#f5c518");
  assert.strictEqual(yellow.text, "sombre");
  assert.ok(!yellow.ok && yellow.inkRatio < 3, "liens sur blanc illisibles");
  const mid = contrastInfo("#777777");
  assert.ok(!mid.ok);
  assert.strictEqual(contrastInfo("rouge"), null);
  assert.strictEqual(fr1(2.449), "2,4");
  // le réglage stocké n'est jamais modifié par l'avertissement
  assert.match(admin, /colorIn\.addEventListener\("input", checkColor\)/);
  assert.doesNotMatch(grab(admin, /const checkColor = [\s\S]*?\n  \};/), /\.value\s*=/);
});

test("M2 : les messages passent dans la fenêtre modale ouverte", () => {
  const t = grab(admin, /window\.toast = function[\s\S]*?\n\};/);
  assert.match(t, /dialog\[open\]/);
  assert.match(t, /role: bad \? "alert" : "status"/);
  assert.match(t, /document\.body\.append\(el\)/, "retour dans la page à la fermeture");
});

test("m15 : plus aucun confirm() natif, confirmBox nomme l'élément", () => {
  for (const [n, src] of [["admin.js", admin], ["admin-mail.js", mail], ["admin-sms.js", sms]]) assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, ""), /[^\w.]confirm\(/, n);
  assert.ok((admin.match(/confirmBox\(/g) || []).length >= 15);
  assert.match(admin, /Supprimer le service « \$\{s\.name\} »/);
  assert.match(admin, /Supprimer le compte de \$\{u\.name\}/);
  assert.match(admin, /autofocus: true/, "Annuler par défaut");
});

test("m1/m23 : une modale ouverte se ferme quand l'adresse change", () => {
  assert.match(admin, /hashchange", async \(\) => \{ if \(!ME\) return; document\.querySelectorAll\("dialog\[open\]"\)\.forEach\(\(d\) => d\.close\(\)\)/);
});

test("m13 : « Apparence » partout, plus de « Personnalisation » dans l'administration", () => {
  for (const [n, src] of [["admin.js", admin], ["admin-mail.js", mail], ["admin-sms.js", sms], ["fr.json", fs.readFileSync(path.join(__dirname, "../src/locales/fr.json"), "utf8")]]) assert.doesNotMatch(src, /Personnalisation/, n);
  assert.match(admin, /\["settings", "Apparence", settingsPage/);
  assert.match(admin, /mount\(el, h\("h1", \{\}, "Apparence"\)/);
});

test("m8/m22 : filtre par défaut « Tous les actifs », colonne Agenda, tri par date", () => {
  assert.match(admin, /let BF = \{ from: null, to: null, status: "active"/);
  assert.match(admin, /\["active", "Tous les actifs"\]/);
  assert.match(admin, /ths\(\["Client", "Service", "Agenda", "Places", "Statut", ""\]\)/);
  assert.match(admin, /"aria-sort"/);
  assert.match(admin, /ACTIVE = \["confirmed", "pending_payment"\]/);
});

test("À propos : « dernière sauvegarde » seulement si l'API la fournit", () => {
  assert.match(admin, /const backupRow = bk === undefined \? \[\]/);
  assert.match(admin, /row\("Dernière sauvegarde"/);
});

test("M3/M4 mobile : menu replié accessible, déconnexion présente, tableaux en cartes", () => {
  assert.match(admin, /class: "navtoggle", "aria-expanded": "false", "aria-controls": "navbody"/);
  assert.match(admin, /h\("div", \{ class: "navbody", id: "navbody" \}/);
  assert.match(admin, /"Se déconnecter"/);
  const mob = grab(css, /\/\* ── Administration ──[\s\S]*$/);
  assert.match(mob, /nav\.side \.who\{display:block\}/);
  assert.match(mob, /nav\.side\.open \.navbody\{display:flex\}/);
  assert.match(mob, /table\.stack td\[data-label\]::before/);
  assert.match(mob, /overflow-wrap:anywhere/);
});

test("S1/M2 : main + lien d'évitement sans casser le routage par hash", () => {
  assert.match(admin, /h\("main", \{ class: "content", id: "main", tabindex: "-1" \}/);
  assert.match(admin, /on: \{ click: \(e\) => \{ e\.preventDefault\(\); content\.focus\(\); \} \}/);
  assert.match(admin, /role: "img", "aria-label": "Rendez-vous des 30 prochains jours/);
});

test("CSS : bloc Administration en fin de fichier, classe .sr-only définie", () => {
  assert.ok(css.indexOf("/* ── Administration ──") > css.indexOf("choix du prestataire"), "bloc en fin de fichier");
  assert.match(css, /\.sr-only\{/);
  assert.match(css, /\.lbl\{/);
});

test("pas d'emoji dans l'interface d'administration", () => {
  for (const src of [admin, mail, sms]) assert.doesNotMatch(src, /[\u{1F300}-\u{1FAFF}]/u);
});
