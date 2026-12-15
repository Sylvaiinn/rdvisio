"use strict";
const root = $("#app");
let ME = null, APPINFO = null, SETTINGS = null, SERVICES = [], RESOURCES = [];
const WD = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const WD_ORDER = [1, 2, 3, 4, 5, 6, 0];
const ROLE = { owner: "Propriétaire", admin: "Administrateur", staff: "Équipe" };
const isAdmin = () => ME && ["owner", "admin"].includes(ME.role);
let SESSION_MSG = null;
/* Un 401 n'est une « session expirée » que pour un appel authentifié (ME connu) : l'échec d'une connexion est géré par l'écran de connexion. */
const run = async (fn) => { try { return await fn(); } catch (e) { if (e.status === 401 && ME) { ME = null; SESSION_MSG = "Votre session a expiré. Reconnectez-vous."; return boot(); } toast(e.message, true); } };
let _uid = 0;
const uid = (p = "f") => p + ++_uid;
const ctrlOf = (n) => (n.matches && n.matches("input,select,textarea") ? n : n.querySelector("input:not([type=hidden]),select,textarea"));
/* Champ étiqueté : le <label> est lié au contrôle par for/id (id généré), l'aide par aria-describedby. */
const field = (label, input, hint) => {
  const c = ctrlOf(input) || input, id = c.id || (c.id = uid());
  const ids = (c.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
  const hid = hint ? id + "-h" : null; if (hid) ids.push(hid);
  if (ids.length) c.setAttribute("aria-describedby", ids.join(" "));
  return h("div", {}, h("label", { for: id }, label), input, hint ? h("div", { class: "muted small", id: hid }, hint) : null);
};
/* Intitulé d'un groupe de contrôles (pas un <label> : il ne désigne aucun champ unique). */
const lbl = (text, id) => h("div", { class: "lbl", id }, text);
/* Les messages passent dans la fenêtre modale ouverte (couche supérieure), sinon elle les masquerait ; ils reviennent dans la page à sa fermeture. */
window.toast = function (msg, bad) {
  const dlg = [...document.querySelectorAll("dialog[open]")].pop();
  const el = h("div", { class: "toast" + (bad ? " bad" : ""), role: bad ? "alert" : "status" }, msg);
  (dlg || document.body).append(el);
  if (dlg) dlg.addEventListener("close", () => { if (el.isConnected) document.body.append(el); }, { once: true });
  setTimeout(() => el.remove(), bad ? 9000 : 3800);
};
/* Confirmation du produit (remplace confirm()) : le texte nomme l'élément et la conséquence ; « Annuler » a le focus par défaut. */
function confirmBox(title, text, ok = "Confirmer", danger = true, items = null) {
  return new Promise((resolve) => {
    let yes = false; const tid = uid("dlg"), pid = uid("dlgp");
    const d = h("dialog", { class: "confirm", "aria-labelledby": tid, "aria-describedby": pid }, h("h2", { id: tid }, title), h("p", { id: pid }, text), items && items.length ? h("ul", { class: "confirm-list", "aria-label": "Éléments concernés" }, items.map((x) => h("li", {}, x))) : null,
      h("div", { class: "row fit dlg-actions", style: "margin-top:16px;justify-content:flex-end" }, h("button", { type: "button", autofocus: true, on: { click: () => d.close() } }, "Annuler"), h("button", { type: "button", class: danger ? "danger" : "primary", on: { click: () => { yes = true; d.close(); } } }, ok)));
    d.addEventListener("close", () => { d.remove(); resolve(yes); });
    document.body.append(d); d.showModal();
  });
}
const ths = (heads) => heads.map((x) => h("th", { scope: "col" }, x || h("span", { class: "sr-only" }, "Actions")));
const cap = (text) => h("caption", { class: "sr-only" }, text);
/* Contraste de la couleur de marque (WCAG) : texte clair ou sombre calculé sur la marque, et lien (« --brand-ink », 82 % marque + noir) sur fond blanc. */
function contrastInfo(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return null;
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255, L = lum(r, g, b);
  const light = ratio(L, 1), dark = ratio(L, lum(17, 17, 17));
  const text = light >= dark ? "clair" : "sombre", textRatio = Math.max(light, dark);
  const inkRatio = ratio(lum(r * 0.82, g * 0.82, b * 0.82), 1);
  return { text, textRatio, inkRatio, ok: textRatio >= 4.5 && inkRatio >= 4.5 };
}
const fr1 = (x) => (Math.floor(x * 10) / 10).toFixed(1).replace(".", ",");
const inp = (name, v = "", o = {}) => h("input", { name, value: v ?? "", ...o });

/* Champ « nouveau mot de passe » : indicateur de robustesse, générateur, copier, afficher/masquer. Le mot de passe ne vit que dans le champ. */
function pwField(label, input, hint) {
  const bars = [0, 1, 2, 3].map(() => h("span", { class: "pw-seg" }));
  const txt = h("span", { class: "pw-label", "aria-live": "polite" });
  const meter = h("div", { class: "pw-meter" }, h("div", { class: "pw-bars", "aria-hidden": "true" }, bars), txt);
  const toggle = h("button", { type: "button", "aria-pressed": "false" }, "Afficher");
  const copy = h("button", { type: "button" }, icon("copy"), "Copier");
  const gen = h("button", { type: "button" }, icon("sparkles"), "Générer");
  const show = (v) => { input.type = v ? "text" : "password"; toggle.textContent = v ? "Masquer" : "Afficher"; toggle.setAttribute("aria-pressed", v ? "true" : "false"); };
  const update = () => {
    const r = pwStrength(input.value);
    const filled = input.value ? Math.max(1, r.score) : 0;
    bars.forEach((b, i) => { b.style.background = i < filled ? r.color : ""; });
    txt.textContent = input.value ? "Robustesse : " + r.label : "";
    txt.style.color = input.value ? r.color : "";
    copy.disabled = !input.value;
  };
  input.addEventListener("input", update);
  toggle.addEventListener("click", () => show(input.type === "password"));
  gen.addEventListener("click", () => { input.value = generatePassword(20); show(true); update(); input.dispatchEvent(new Event("change", { bubbles: true })); });
  copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(input.value); toast("Mot de passe copié."); } catch { input.select(); toast("Copie impossible : sélectionné, faites Ctrl+C.", true); } });
  if (input.form) input.form.addEventListener("reset", () => setTimeout(() => { show(false); update(); }));
  else queueMicrotask(() => { if (input.form) input.form.addEventListener("reset", () => setTimeout(() => { show(false); update(); })); });
  update();
  return field(label, h("div", {}, h("div", { class: "pw-row" }, input, gen, toggle, copy), meter), hint);
}
const sel = (name, opts, v) => h("select", { name }, opts.map(([val, lab]) => h("option", { value: val, selected: String(val) === String(v) }, lab)));
const chk = (name, v, label) => h("label", { style: "font-weight:400;display:flex;align-items:center" }, h("input", { type: "checkbox", name, checked: !!v }), label);
function modal(title, body, actions = []) {
  const hid = uid("dlg");
  const d = h("dialog", { "aria-labelledby": hid }, h("h2", { id: hid }, title), body, h("div", { class: "row fit dlg-actions", style: "margin-top:16px;justify-content:flex-end" }, actions.map((a) => h("button", { type: "button", class: a.class || "", on: { click: async (e) => { const r = await a.run(d, e); if (r !== false) d.close(); } } }, a.label)), h("button", { type: "button", "aria-label": "Fermer la fenêtre : " + title, on: { click: () => d.close() } }, "Fermer")));
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal(); return d;
}
const fd = (form) => Object.fromEntries(new FormData(form));
const statusBadge = (s) => h("span", { class: "badge " + s }, STATUS[s] || s);

/* ---------- connexion / installation ---------- */
/* logos des fournisseurs : boutons carrés sans texte, comme sur BeNote (le nom reste dans l'infobulle et pour les lecteurs d'écran) */
const GOOGLE_G = [["#FFC107", "M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"], ["#FF3D00", "M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"], ["#4CAF50", "M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"], ["#1976D2", "M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571.001-.001.002-.001.003-.002l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"]];
function providerLogo(id) {
  if (id !== "google") return icon("users");
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 48 48"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "plogo");
  for (const [fill, d] of GOOGLE_G) { const p = document.createElementNS(NS, "path"); p.setAttribute("fill", fill); p.setAttribute("d", d); svg.append(p); }
  return svg;
}
const providerRow = (list) => h("div", { class: "providers" }, list.map((p) => h("a", { class: "pbtn", href: p.url, title: "Continuer avec " + p.label, "aria-label": "Continuer avec " + p.label }, providerLogo(p.id))));
const AUTH_ERRORS = {
  forbidden: "Accès refusé : ce compte n'est autorisé par aucun groupe ni domaine. Demandez à un administrateur de l'ouvrir.",
  state: "La session de connexion a expiré. Réessayez.",
  exists: "Un compte existe déjà avec cette adresse et ne peut pas être rattaché.",
  disabled: "Ce compte est désactivé.",
  email: "Le fournisseur n'a pas transmis d'adresse e-mail vérifiée. Un administrateur peut autoriser les adresses non vérifiées dans Accès.",
  mfa: "Le fournisseur n'a pas confirmé une double authentification, exigée par cette instance.",
  claims: "La réponse du fournisseur est invalide (émetteur, client ou délai).",
  token: "Le fournisseur a refusé l'échange du code : vérifiez l'identifiant et le secret client.",
  error: "Le fournisseur est injoignable ou a répondu de façon inattendue.",
};
async function boot() {
  try {
    const r = await api("GET", "/api/admin/me");
    ME = r.user; APPINFO = r.app; setCsrf(r.csrf);
    const cfg = await api("GET", "/api/public/config"); setTz(cfg.tz);
    return shell();
  } catch (e) { if (e.status !== 401) return mount(root, h("main", { class: "card" }, notice(e.message))); }
  const cfg = await api("GET", "/api/public/config");
  const link = new URLSearchParams(location.search).get("link");
  if (link) { const pend = await api("GET", "/api/admin/sso/pending-link"); if (pend.pending) return linkScreen(cfg, pend.pending); }
  loginScreen(cfg);
}
/* Soumission d'un formulaire de connexion : l'erreur s'affiche dans un role=alert au-dessus du bouton, l'e-mail est conservé, le champ fautif reçoit le focus. */
function authSubmit(f, errBox, call, keepPw) {
  const btn = f.querySelector("button[type=submit]"), pw = f.querySelector("[name=password]"), totp = f.querySelector("[name=totp]"), tw = f.querySelector(".totp");
  return async (e) => {
    e.preventDefault(); mount(errBox); btn.disabled = true;
    try { const r = await call(fd(f)); setCsrf(r.csrf); history.replaceState({}, "", "/admin"); boot(); }
    catch (er) {
      btn.disabled = false;
      if (er.data && er.data.totp_required && tw) { tw.classList.remove("hidden"); mount(errBox, h("div", { class: "notice warn" }, icon("alert"), "Saisissez votre code à deux facteurs.")); totp.focus(); return; }
      mount(errBox, h("div", { class: "notice err" }, icon("alert"), er.message));
      const target = tw && !tw.classList.contains("hidden") ? totp : pw;
      if (target === pw && !keepPw) pw.value = "";
      const ids = (target.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== "login-err"); ids.push("login-err");
      target.setAttribute("aria-invalid", "true"); target.setAttribute("aria-describedby", ids.join(" ")); target.focus();
      target.addEventListener("input", () => target.removeAttribute("aria-invalid"), { once: true });
    }
  };
}
function linkScreen(cfg, pend) {
  const errBox = h("div", { id: "login-err", role: "alert" });
  const f = h("form", { on: { submit: (e) => submit(e) } },
    h("div", { class: "login-head" }, h("img", { src: "/static/logo.svg", alt: "", class: "logo" }), h("h1", {}, "Rattacher votre compte"),
      h("p", { class: "muted" }, `Un compte local existe déjà pour ${pend.email}. Confirmez qu'il est à vous avec son mot de passe : la connexion ${pend.provider === "google" ? "Google" : "SSO"} sera ensuite reliée à ce compte.`)),
    field("Mot de passe du compte local", inp("password", "", { type: "password", required: true, autocomplete: "current-password" })),
    h("div", { class: "totp hidden" }, field("Code à deux facteurs", inp("totp", "", { inputMode: "numeric", autocomplete: "one-time-code", maxLength: 30 }))),
    errBox, h("div", { class: "mt" }, h("button", { class: "primary big", type: "submit" }, "Rattacher et se connecter")),
    h("p", { class: "muted small mt" }, h("a", { href: "/admin" }, "Annuler")));
  const submit = authSubmit(f, errBox, (d) => api("POST", "/api/admin/sso/link", d), true);
  mount(root, h("main", { class: "card login", id: "main" }, f));
}
function loginScreen(cfg) {
  const err = new URLSearchParams(location.search).get("auth_error");
  const setup = cfg.needs_setup;
  const errBox = h("div", { id: "login-err", role: "alert" });
  const f = h("form", { on: { submit: (e) => submit(e) } },
    h("div", { class: "login-head" }, h("img", { src: (!setup && cfg.logo_url) || "/static/logo.svg", alt: "", class: "logo" }), h("h1", {}, setup ? "Bienvenue sur Rdvisio" : cfg.name), h("p", { class: "muted" }, setup ? "Créez le compte propriétaire. Il pourra ensuite ajouter son équipe." : "Connectez-vous pour gérer vos rendez-vous.")),
    err ? notice((Object.hasOwn(AUTH_ERRORS, err) && AUTH_ERRORS[err]) || "Échec de la connexion.", "err") : null,
    !setup && cfg.auth.providers.length ? [providerRow(cfg.auth.providers), h("div", { class: "or" }, h("span", {}, "ou avec un mot de passe"))] : null,
    setup ? [field("Nom de l'établissement", inp("brand_name", "", { maxLength: 80, placeholder: "Cabinet Dupont" })), field("Votre nom", inp("name", "", { required: true })), cfg.setup_token_required ? field("Code d'installation", inp("setup_token", "", { type: "password", required: true, autocomplete: "off" }), "Valeur de la variable SETUP_TOKEN du serveur.") : null] : null,
    field("E-mail", inp("email", "", { type: "email", required: true, autocomplete: "username" })),
    (setup ? pwField : field)("Mot de passe", inp("password", "", { type: "password", required: true, autocomplete: setup ? "new-password" : "current-password", minLength: setup ? 12 : 1 }), setup ? "12 caractères minimum, lettres et chiffres." : null),
    !setup ? h("div", { class: "totp hidden" }, field("Code à deux facteurs", inp("totp", "", { inputMode: "numeric", autocomplete: "one-time-code", maxLength: 30 }))) : null,
    errBox, h("div", { class: "mt" }, h("button", { class: "primary big", type: "submit" }, setup ? "Créer le compte" : "Se connecter")));
  const submit = authSubmit(f, errBox, (d) => (setup ? api("POST", "/api/admin/setup", d) : api("POST", "/api/admin/login", d)), setup);
  mount(root, h("main", { class: "card login", id: "main" }, f));
  if (SESSION_MSG && !setup) { mount(errBox, h("div", { class: "notice warn" }, icon("alert"), SESSION_MSG)); SESSION_MSG = null; }
  if (!setup && !cfg.auth.local) f.querySelectorAll("input,button[type=submit]").forEach((x) => x.disabled = true);
}

/* ---------- coque ---------- */
const PAGES = [
  ["dashboard", "Tableau de bord", dashboard, false, "grid"], ["agenda", "Agenda", agendaPage, false, "calendar"], ["bookings", "Rendez-vous", bookingsPage, false, "list"], ["waitlist", "Liste d'attente", waitlistPage, false, "users"], ["services", "Services", servicesPage, true, "layers"], ["resources", "Agendas et horaires", resourcesPage, true, "clock"],
  ["settings", "Apparence", settingsPage, true, "sparkles"], ["payment", "Paiement", paymentPage, true, "euro"], ["waitcfg", "Réglages de la liste d'attente", waitcfgPage, true, "sliders"], ["ops", "Fonctionnement", opsPage, true, "sliders"], ["email", "Courriels (SMTP)", emailPage, true, "mail"], ["mailtpl", "Modèles de courriels", mailtplPage, true, "pencil"], ["sms", "Messages courts (SMS)", smsPage, true, "phone"], ["access", "Accès (SSO)", accessPage, true, "key"], ["team", "Équipe", teamPage, true, "users"], ["integrations", "Intégrations", integrationsPage, true, "plug"], ["audit", "Journal d'audit", auditPage, true, "shield"], ["privacy", "Données personnelles", privacyPage, true, "shield"], ["account", "Mon compte", accountPage, false, "user"], ["about", "À propos", aboutPage, true, "info"],
];
/* Menu : groupes. "flat" = entrées directes ; "tabs" = une entrée qui ouvre une page à sous-onglets ; sinon groupe dépliable. */
const MENU = [
  { id: "activity", label: "Activité", flat: true, items: ["dashboard", "agenda", "bookings", "waitlist"] },
  { id: "offer", label: "Offre", icon: "layers", tabs: ["services", "resources", "payment", "waitcfg"] },
  { id: "comm", label: "Communication", icon: "mail", tabs: ["email", "mailtpl", "sms"] },
  { id: "look", label: "Apparence", icon: "sparkles", items: ["settings"] },
  { id: "access", label: "Accès et équipe", icon: "key", tabs: ["access", "team"] },
  { id: "data", label: "Données et sécurité", icon: "shield", tabs: ["audit", "privacy"] },
  { id: "system", label: "Système", icon: "plug", tabs: ["ops", "integrations", "about"] },
];
const pageById = (id) => PAGES.find((p) => p[0] === id);
const pageVisible = (id) => { const p = pageById(id); return !!p && (!p[3] || isAdmin()); };
const NAV_KEY = "rdv-nav-open";
const navOpen = () => { try { const v = JSON.parse(localStorage.getItem(NAV_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
// sous-onglets : composant unique, liens simples (retour navigateur natif)
function subTabs(ids, curId) {
  return h("nav", { class: "subtabs", "aria-label": "Sections" }, ids.filter(pageVisible).map((id) => h("a", { href: "#" + id, class: "subtab", "aria-current": id === curId ? "page" : null }, pageById(id)[1])));
}
function navLink(id, cur, label, ic) { const p = pageById(id); return h("a", { class: "nav", href: "#" + id, "aria-current": id === cur ? "page" : null }, icon(ic || p[4]), h("span", {}, label || p[1])); }
function sideMenu(cur) {
  const open = navOpen();
  return MENU.map((g) => {
    const vis = (g.tabs || g.items).filter(pageVisible);
    if (!vis.length) return null;
    const here = vis.includes(cur);
    if (g.flat) return vis.map((id) => navLink(id, cur));
    if (g.tabs) return h("a", { class: "nav", href: "#" + vis[0], "aria-current": here ? "page" : null }, icon(g.icon), h("span", {}, g.label));
    if (vis.length === 1) return navLink(vis[0], cur, g.label, g.icon);
    const isOpen = here || !!open[g.id];
    const list = h("div", { class: "navsub", id: "navg-" + g.id }, vis.map((id) => navLink(id, cur)));
    const btn = h("button", { type: "button", class: "nav navgroup", "aria-expanded": String(isOpen), "aria-controls": "navg-" + g.id, on: { click: () => {
      if (here) return; // le groupe de la page courante reste ouvert
      const o = btn.getAttribute("aria-expanded") !== "true"; btn.setAttribute("aria-expanded", String(o)); wrap.classList.toggle("open", o);
      const st = navOpen(); st[g.id] = o; try { localStorage.setItem(NAV_KEY, JSON.stringify(st)); } catch {}
    } } }, icon(g.icon), h("span", {}, g.label), icon("right"));
    const wrap = h("div", { class: "navwrap" + (isOpen ? " open" : "") }, btn, list);
    return wrap;
  });
}
async function shell() {
  const page = (location.hash.slice(1) || "dashboard").split("?")[0];
  const cur = PAGES.find((p) => p[0] === page && (!p[3] || isAdmin())) || PAGES[0];
  const content = h("main", { class: "content", id: "main", tabindex: "-1" });
  const skip = h("a", { class: "skip", href: "#main", on: { click: (e) => { e.preventDefault(); content.focus(); } } }, "Aller au contenu");
  const nav = h("nav", { class: "side", "aria-label": "Navigation" });
  const toggle = h("button", { type: "button", class: "navtoggle", "aria-expanded": "false", "aria-controls": "navbody", on: { click: () => { const o = toggle.getAttribute("aria-expanded") !== "true"; toggle.setAttribute("aria-expanded", String(o)); nav.classList.toggle("open", o); } } }, icon("list"), h("span", {}, "Menu : " + cur[1]), icon("right"));
  nav.addEventListener("keydown", (e) => { if (e.key === "Escape" && nav.classList.contains("open")) { toggle.setAttribute("aria-expanded", "false"); nav.classList.remove("open"); toggle.focus(); } });
  document.title = `${cur[1]} — ${APPINFO.name}`;
  nav.append(toggle, h("div", { class: "brandrow" }, h("img", { src: "/static/logo.svg", alt: "" }), h("div", {}, h("b", {}, APPINFO.name), h("span", {}, "Administration"))),
    h("div", { class: "navbody", id: "navbody" }, sideMenu(cur[0]),
      h("div", { class: "sep" }), h("a", { class: "nav", href: "/book", target: "_blank", rel: "noopener" }, icon("external"), h("span", {}, "Page de réservation", h("span", { class: "sr-only" }, " (s'ouvre dans un nouvel onglet)"))),
      h("div", { class: "acct" }, navLink("account", cur[0])),
      h("div", { class: "who" }, h("b", {}, ME.name), h("div", { class: "muted" }, ROLE[ME.role]), h("button", { type: "button", class: "link", style: "padding:6px 0 0", on: { click: logout } }, icon("logout"), "Se déconnecter"))));
  mount(root, skip, h("div", { class: "app" }, nav, content));
  [SERVICES, RESOURCES] = await Promise.all([api("GET", "/api/admin/services").then((r) => r.items), api("GET", "/api/admin/resources").then((r) => r.items)]);
  SETTINGS = (await api("GET", "/api/admin/settings")).settings;
  const grp = MENU.find((g) => g.tabs && g.tabs.includes(cur[0]));
  let target = content;
  if (grp) { target = h("div", { class: "tabbody" }); const tabs = subTabs(grp.tabs, cur[0]); content.append(tabs, target); const ct = tabs.querySelector("[aria-current=page]"); if (ct && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = Math.max(0, ct.offsetLeft - 40); }
  await run(() => cur[2](target, new URLSearchParams(location.hash.split("?")[1] || "")));
  if (isAdmin() && SETTINGS.update_check && cur[0] !== "about") run(() => updateBanner(content));
}
async function logout() { await run(async () => { try { await api("POST", "/api/admin/logout", {}); } catch (e) { if (e.status !== 401) throw e; } ME = null; setCsrf(null); boot(); }); }
/* Changement d'adresse (lien, bouton Précédent) : une fenêtre ouverte ne doit pas rester au-dessus de la nouvelle page. */
window.addEventListener("hashchange", async () => { if (!ME) return; document.querySelectorAll("dialog[open]").forEach((d) => d.close()); await shell(); const m = $("main.content"); if (m) m.focus({ preventScroll: true }); });
const pageHead = (title, sub, ...actions) => h("div", { class: "bar" }, h("div", { class: "pagehead", style: "margin:0" }, h("h1", {}, title), sub ? h("p", {}, sub) : null), actions.length ? h("div", { class: "row fit" }, actions) : null);

/* ---------- tableau de bord ---------- */
const itemRow = (b) => h("div", { class: "item" }, h("div", { class: "t" }, h("b", {}, fmtTime(b.start)), h("span", {}, fmtShortDay(b.start))), h("div", { class: "w" }, h("b", {}, b.name), h("span", { class: "muted small" }, b.service.name)),
  b.visio_url ? h("span", { class: "badge done", title: "Visioconférence" }, icon("video")) : null, h("button", { class: "ghost", "aria-label": `Détails du rendez-vous de ${b.name}, ${fmtShortDay(b.start)} ${fmtTime(b.start)}`, on: { click: () => bookingDetail(b.id) } }, icon("right")));
async function dashboard(el) {
  const d = await api("GET", "/api/admin/dashboard");
  d.busy_stale = 0; if (SETTINGS.busy_enabled && isAdmin()) { try { d.busy_stale = (await api("GET", "/api/admin/busy")).stale; } catch {} }
  const s = d.stats30, n = d.statsNext30;
  const wdMax = Math.max(1, ...n.weekday);
  const hello = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: d.tz }).format(new Date());
  mount(el, pageHead("Bonjour " + ME.name.split(" ")[0] + "", hello.charAt(0).toUpperCase() + hello.slice(1), h("button", { class: "primary", on: { click: () => newBooking() } }, icon("plus"), "Nouveau rendez-vous")),
    d.busy_stale ? h("div", { class: "notice warn" }, icon("alert"), h("div", {}, `${d.busy_stale} calendrier(s) externe(s) non synchronisé(s) depuis longtemps : les derniers événements connus sont utilisés. `, h("a", { href: "#resources" }, "Voir l'état"))) : null,
    !APPINFO.smtp && isAdmin() ? h("div", { class: "notice warn" }, icon("alert"), h("div", {}, "L'envoi d'e-mails n'est pas configuré : les clients ne reçoivent ni confirmation ni rappel. ", h("a", { href: "#email" }, "Configurer les courriels"))) : null,
    !SERVICES.length && isAdmin() ? h("div", { class: "card" }, h("h2", {}, "Démarrage rapide"), h("p", { class: "muted" }, "Aucun service n'existe encore. Partez d'un modèle métier prêt à l'emploi, ou créez vos services un par un."), h("div", { class: "row fit" }, h("a", { class: "btn primary", href: "#services" }, icon("sparkles"), "Choisir un modèle"), h("a", { class: "btn", href: "#services" }, "Créer un service"))) : null,
    h("div", { class: "stats" }, [["calendar", "À venir (30 jours)", n.confirmed], ["check", "Réalisés (30 jours)", s.done + s.confirmed], ["ban", "Annulés (30 jours)", s.cancelled], ["trend", "Taux d'absence", Math.round(s.noshow_rate * 100) + " %"]].map(([ic, l, v]) => h("div", { class: "stat" }, h("div", { class: "ic" }, icon(ic)), h("span", { class: "l" }, l), h("b", {}, v)))),
    h("div", { class: "cols" },
      h("div", {}, h("div", { class: "card" }, h("h2", {}, "Aujourd'hui"), d.today.length ? d.today.map(itemRow) : h("div", { class: "empty" }, icon("calendar"), h("span", {}, "Rien de prévu aujourd'hui."))),
        h("div", { class: "card" }, h("h2", {}, "Prochains rendez-vous"), d.upcoming.length ? d.upcoming.map(itemRow) : h("div", { class: "empty" }, icon("inbox"), h("span", {}, "Aucun rendez-vous à venir. Partagez votre lien de réservation !"), h("a", { class: "btn", href: "/book", target: "_blank", rel: "noopener" }, icon("external"), "Ouvrir ma page", h("span", { class: "sr-only" }, " (s'ouvre dans un nouvel onglet)"))))),
      h("div", {}, h("div", { class: "card" }, h("h2", {}, "Charge des 30 prochains jours"), h("div", { class: "bars", role: "img", "aria-label": "Rendez-vous des 30 prochains jours par jour de la semaine : " + WD_ORDER.map((i) => `${WD[i].toLowerCase()} ${n.weekday[i]}`).join(", ") }, WD_ORDER.map((i) => { const b = h("div", { title: `${WD[i]} : ${n.weekday[i]}` }, h("em", {}, n.weekday[i] || ""), h("span", {}, WD[i].slice(0, 3))); b.style.height = Math.max(4, Math.round(n.weekday[i] / wdMax * 100)) + "%"; return b; }))),
        h("div", { class: "card" }, h("h2", {}, "Partager ma page"), h("p", { class: "muted small" }, "Lien à mettre sur votre site, vos réseaux ou votre signature d'e-mail."), h("pre", { class: "mono" }, APPINFO.public_url + "/book"),
          h("button", { on: { click: () => { navigator.clipboard.writeText(APPINFO.public_url + "/book").then(() => toast("Lien copié.")); } } }, icon("copy"), "Copier le lien")))));
}

/* ---------- agenda hebdomadaire ---------- */
let AG = { monday: null, res: "" };
const mondayOf = (key) => { const [y, m, d] = key.split("-").map(Number); const wd = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; return addDaysKey(key, -wd); };
async function agendaPage(el) {
  if (!AG.monday) AG.monday = mondayOf(todayKey());
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(AG.monday, i));
  const dayStart = (k) => zoned(...k.split("-").map(Number), 0, 0);
  const from = dayStart(days[0]), to = dayStart(addDaysKey(days[6], 1));
  const q = new URLSearchParams({ from, to, limit: 800 }); if (AG.res) q.set("resourceId", AG.res);
  const items = (await api("GET", "/api/admin/bookings?" + q)).items.filter((b) => b.status !== "cancelled");
  // plage horaire affichée : ouvertures + rendez-vous
  let h0 = 8, h1 = 19;
  for (const r of RESOURCES) for (const a of r.availability) { h0 = Math.min(h0, +a.start.slice(0, 2)); h1 = Math.max(h1, Math.ceil(+a.end.slice(0, 2) + (+a.end.slice(3) ? 1 : 0))); }
  for (const b of items) { h0 = Math.min(h0, Math.floor((b.start - dayStart(dayKey(b.start))) / 3600000)); h1 = Math.max(h1, Math.ceil((b.end - dayStart(dayKey(b.start))) / 3600000)); }
  h0 = Math.max(0, h0); h1 = Math.min(24, h1);
  const HH = 58, height = (h1 - h0) * HH;
  const openWd = new Set(); for (const r of RESOURCES.filter((x) => x.active && (!AG.res || String(x.id) === AG.res))) for (const a of r.availability) openWd.add(a.weekday);
  const title = `${fmt(from, { day: "numeric", month: "long" })} – ${fmt(to - 1, { day: "numeric", month: "long", year: "numeric" })}`;
  const gutter = h("div", { class: "gutter", style: `height:${height}px` }, Array.from({ length: h1 - h0 }, (_, i) => { const t = h("span", {}, `${pad(h0 + i)}:00`); t.style.top = i * HH + "px"; return i ? t : null; }));
  const dayLabel = (k) => { const [y, m, d] = k.split("-").map(Number); return fmt(zoned(y, m, d, 12, 0), { weekday: "long", day: "numeric", month: "long" }); };
  const cols = days.map((k) => {
    const [y, m, d] = k.split("-").map(Number), wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const col = h("div", { class: "daycol" + (openWd.size && !openWd.has(wd) ? " off" : ""), role: "group", "aria-label": dayLabel(k), style: `height:${height}px`, title: "Cliquer pour créer un rendez-vous", on: { click: (e) => { if (e.target !== col && !e.target.classList.contains("hl")) return; const mins = Math.round(((e.offsetY + (e.target === col ? 0 : e.target.offsetTop)) / HH * 60 + h0 * 60) / 30) * 30; newBooking(zoned(y, m, d, Math.floor(mins / 60), mins % 60)); } } });
    for (let i = 1; i < h1 - h0; i++) { const l = h("div", { class: "hl" }); l.style.top = i * HH + "px"; col.append(l); }
    const ds = dayStart(k), evs = items.filter((b) => dayKey(b.start) === k).sort((a, b) => a.start - b.start);
    const lanes = []; // affectation de colonnes aux rendez-vous qui se chevauchent
    for (const b of evs) { let l = lanes.findIndex((end) => end <= b.start); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = b.end; b._l = l; }
    for (const b of evs) {
      const top = (b.start - ds) / 3600000 * HH - h0 * HH, hgt = Math.max(24, (b.end - b.start) / 3600000 * HH - 2);
      const svc = SERVICES.find((x) => x.id === b.service.id), n = lanes.length;
      const ev = h("button", { class: "ev" + (b.end < Date.now() ? " past" : ""), title: `${b.name} — ${b.service.name}`, "aria-label": `${fmtTime(b.start)} ${b.name}, ${b.service.name}, ${dayLabel(k)}, fin ${fmtTime(b.end)}, ${STATUS[b.status] || b.status}`, on: { click: (e) => { e.stopPropagation(); bookingDetail(b.id); } } }, h("b", {}, `${fmtTime(b.start)} ${b.name}`), hgt > 40 ? b.service.name : null);
      ev.style.top = top + "px"; ev.style.height = hgt + "px"; ev.style.setProperty("--c", (svc && svc.color) || "#2f6b4f");
      if (n > 1) { ev.style.left = `calc(${b._l / n * 100}% + 2px)`; ev.style.right = `calc(${(1 - (b._l + 1) / n) * 100}% + 2px)`; }
      col.append(ev);
    }
    if (k === todayKey() && Date.now() >= ds + h0 * 3600000 && Date.now() <= ds + h1 * 3600000) { const nl = h("div", { class: "nowline" }); nl.style.top = ((Date.now() - ds) / 3600000 * HH - h0 * HH) + "px"; col.append(nl); }
    return col;
  });
  const head = h("div", { class: "week-head" }, h("div", {}), days.map((k) => { const [y, m, d] = k.split("-").map(Number); const ms = zoned(y, m, d, 12, 0); return h("div", { class: k === todayKey() ? "today" : "", "aria-current": k === todayKey() ? "date" : null }, h("span", { "aria-hidden": "true" }, fmt(ms, { weekday: "short" })), h("b", { "aria-hidden": "true" }, d), h("span", { class: "sr-only" }, dayLabel(k))); }));
  mount(el, pageHead("Agenda", title,
    h("div", { class: "row fit mid" }, RESOURCES.length > 1 ? h("select", { style: "width:auto", "aria-label": "Agenda", on: { change: (e) => { AG.res = e.target.value; agendaPage(el); } } }, h("option", { value: "" }, "Tous les agendas"), RESOURCES.map((r) => h("option", { value: r.id, selected: String(r.id) === AG.res }, r.name))) : null,
      h("button", { "aria-label": "Semaine précédente", on: { click: () => { AG.monday = addDaysKey(AG.monday, -7); agendaPage(el); } } }, icon("left")), h("button", { on: { click: () => { AG.monday = mondayOf(todayKey()); agendaPage(el); } } }, "Aujourd'hui"), h("button", { "aria-label": "Semaine suivante", on: { click: () => { AG.monday = addDaysKey(AG.monday, 7); agendaPage(el); } } }, icon("right")),
      h("button", { class: "primary", on: { click: () => newBooking() } }, icon("plus"), "Nouveau"))),
    h("div", { class: "week" }, head, h("div", { class: "week-body", id: "wb" }, gutter, cols)));
  const wb = $("#wb"); const nowH = (Date.now() - dayStart(todayKey())) / 3600000;
  if (wb && AG.monday === mondayOf(todayKey()) && nowH > h0 && nowH < h1) wb.scrollTop = Math.max(0, (nowH - h0 - 1.5) * HH);
}

/* ---------- rendez-vous ---------- */
let BF = { from: null, to: null, status: "active", q: "", order: null, page: 0 };
const BPAGE = 50;
/* Liste paginée : le total vient de l'en-tête X-Total-Count. */
async function getWithTotal(url) {
  const r = await fetch(url, { headers: { accept: "application/json", "x-lang": I18N.lang }, credentials: "same-origin" });
  let data = null; try { data = await r.json(); } catch {}
  if (!r.ok) throw Object.assign(new Error((data && data.error) || t("common.error", { status: r.status })), { status: r.status, data });
  const n = parseInt(r.headers.get("x-total-count"), 10);
  return { data, total: Number.isFinite(n) ? n : null };
}
const ACTIVE = ["confirmed", "pending_payment"];
async function bookingsPage(el) {
  if (!BF.from) { BF.from = todayKey(); BF.to = addDaysKey(todayKey(), 30); }
  const f = h("form", { class: "row end", on: { submit: (e) => { e.preventDefault(); BF = { ...fd(f), order: BF.order, page: 0 }; bookingsPage(el); } } },
    field("Du", inp("from", BF.from, { type: "date" })), field("Au", inp("to", BF.to, { type: "date" })),
    field("Statut", sel("status", [["active", "Tous les actifs"], ["", "Tous les statuts"], ["confirmed", "Confirmés"], ["pending_payment", "En attente de paiement"], ["done", "Terminés"], ["noshow", "Absents"], ["cancelled", "Annulés"]], BF.status)), field("Recherche", inp("q", BF.q, { type: "search", placeholder: "Nom, e-mail, référence" })), h("button", { class: "primary" }, "Filtrer"));
  const [fy, fm, fdd] = BF.from.split("-").map(Number), [ty, tm, td] = BF.to.split("-").map(Number);
  const order = BF.order || (BF.status === "cancelled" || BF.status === "done" ? "desc" : "asc");
  const q = new URLSearchParams({ from: zoned(fy, fm, fdd, 0, 0), to: zoned(ty, tm, td + 1, 0, 0), order });
  if (BF.status) q.set("status", BF.status); if (BF.q) q.set("q", BF.q);
  const exportQ = new URLSearchParams(q);
  q.set("limit", BPAGE); q.set("offset", (BF.page || 0) * BPAGE);
  const { data: r, total: tot } = await getWithTotal("/api/admin/bookings?" + q);
  const items = r.items, total = tot === null ? items.length : tot, first = (BF.page || 0) * BPAGE;
  if (!items.length && first > 0) { BF.page = Math.max(0, Math.ceil(total / BPAGE) - 1); return bookingsPage(el); }
  const goPage = (d) => { BF.page = (BF.page || 0) + d; bookingsPage(el).then(() => { const x = $("#bk-sum"); if (x) x.focus(); }); };
  const pager = h("nav", { class: "pager", "aria-label": "Pagination des rendez-vous" },
    h("button", { type: "button", disabled: first <= 0, on: { click: () => goPage(-1) } }, "Précédent"),
    h("span", { id: "bk-sum", class: "muted small", tabindex: "-1", role: "status" }, total ? `Rendez-vous ${first + 1} à ${first + items.length} sur ${total}` : "Aucun rendez-vous"),
    h("button", { type: "button", disabled: first + items.length >= total, on: { click: () => goPage(1) } }, "Suivant"));
  const agendaOf = (b) => (b.resource_ids || []).map((id) => (RESOURCES.find((x) => x.id === id) || {}).name).filter(Boolean).join(", ") || "—";
  const sortTh = h("th", { scope: "col", "data-label": "Date", "aria-sort": order === "desc" ? "descending" : "ascending" }, h("button", { type: "button", class: "link", "aria-label": "Date : trier du plus " + (order === "desc" ? "ancien au plus récent" : "récent au plus ancien"), on: { click: () => { BF.order = order === "desc" ? "asc" : "desc"; bookingsPage(el); } } }, "Date", h("span", { "aria-hidden": "true" }, order === "desc" ? " ↓" : " ↑")));
  mount(el, h("div", { class: "bar" }, h("h1", {}, "Rendez-vous"), h("div", { class: "row fit" }, isAdmin() ? h("a", { class: "btn", href: "/api/admin/bookings/export?" + exportQ }, "Exporter (CSV)") : null, h("button", { class: "primary", on: { click: () => newBooking() } }, "+ Nouveau"))),
    h("div", { class: "card" }, f), h("div", { class: "card scroll" }, items.length ? h("table", {}, cap("Rendez-vous"), h("thead", {}, h("tr", {}, sortTh, ths(["Client", "Service", "Agenda", "Places", "Statut", ""]))), h("tbody", {}, items.map((b) => h("tr", {},
      h("td", {}, fmtShortDay(b.start) + " " + fmtTime(b.start)), h("td", {}, b.name, h("div", { class: "muted small" }, b.email)), h("td", { class: "lng" }, b.service.name), h("td", { class: "lng" }, agendaOf(b)), h("td", {}, String(b.seats || 1)), h("td", {}, statusBadge(b.status)),
      h("td", { class: "right" }, h("button", { class: "link", "aria-label": `Détails du rendez-vous de ${b.name}, ${fmtShortDay(b.start)} ${fmtTime(b.start)}`, on: { click: () => bookingDetail(b.id) } }, "Détails")))))) : h("p", { class: "muted" }, "Aucun rendez-vous pour ces critères."), pager));
}
/* ---------- liste d'attente ---------- */
let WF = { status: "", serviceId: "", date: "" };
const WSTATUS = { waiting: "En attente", offered: "Offerte", expired: "Expirée", converted: "Convertie", unsubscribed: "Désinscrit" };
async function waitlistPage(el) {
  const f = h("form", { class: "row end", on: { submit: (e) => { e.preventDefault(); WF = { ...fd(f) }; waitlistPage(el); } } },
    field("Service", sel("serviceId", [["", "Tous"], ...SERVICES.map((s) => [s.id, s.name])], WF.serviceId)), field("Jour", inp("date", WF.date, { type: "date" })),
    field("Statut", sel("status", [["", "Tous"], ...Object.entries(WSTATUS)], WF.status)), h("button", { class: "primary" }, "Filtrer"));
  const q = new URLSearchParams(); for (const k of ["status", "serviceId", "date"]) if (WF[k]) q.set(k, WF[k]);
  const r = await api("GET", "/api/admin/waitlist?" + q);
  const act = (label, fn, cls, aria, ask) => h("button", { class: cls || "link", "aria-label": aria, on: { click: async () => { if (ask && !(await confirmBox(ask[0], ask[1], ask[2]))) return; try { await fn(); toast("Fait."); waitlistPage(el); } catch (e) { toast(e.message, true); } } } }, label);
  mount(el, h("div", { class: "bar" }, h("h1", {}, "Liste d'attente"), isAdmin() ? h("a", { href: "#waitcfg" }, "Réglages") : null, h("span", { class: "muted small" }, `Mode : ${r.mode === "first" ? `premier inscrit (maintien ${r.hold_hours} h)` : "tous les inscrits"}` + (r.enabled ? "" : " — désactivée")), h("span", { class: "muted small" }, Object.entries(r.counts).map(([k, v]) => `${WSTATUS[k] || k} : ${v}`).join(" · "))),
    h("div", { class: "card" }, f), h("div", { class: "card scroll" }, r.items.length ? h("table", {}, cap("Liste d'attente"), h("thead", {}, h("tr", {}, ths(["Jour", "Service", "Personne", "Places", "Statut", "Inscrit le", ""]))), h("tbody", {}, r.items.map((w) => h("tr", {},
      h("td", {}, w.date), h("td", {}, w.service || "—", w.provider_name ? h("div", { class: "muted small" }, w.provider_name) : null), h("td", {}, w.name, h("div", { class: "muted small" }, w.email)), h("td", {}, String(w.seats)),
      h("td", {}, h("span", { class: "badge " + w.status }, WSTATUS[w.status] || w.status), w.expires_at ? h("div", { class: "muted small" }, "jusqu'au " + fmtShortDay(w.expires_at) + " " + fmtTime(w.expires_at)) : null),
      h("td", {}, fmtShortDay(w.created_at) + " " + fmtTime(w.created_at)),
      h("td", { class: "right" }, w.status !== "converted" ? act(w.status === "offered" ? "Renotifier" : "Notifier", () => api("POST", `/api/admin/waitlist/${w.id}/notify`, {}), null, `${w.status === "offered" ? "Renotifier" : "Notifier"} ${w.name} (${w.service || "service"}, ${w.date})`) : null, " ", act("Supprimer", () => api("DELETE", "/api/admin/waitlist/" + w.id), "link danger", `Supprimer l'inscription de ${w.name} (${w.service || "service"}, ${w.date})`, ["Supprimer cette inscription ?", `${w.name} (${w.email}) ne sera plus sur la liste d'attente de ${w.service || "ce service"} pour le ${w.date} et ne sera plus prévenu si une place se libère.`, "Supprimer"])))))) : h("p", { class: "muted" }, "Aucune entrée pour ces critères.")));
}
async function bookingDetail(id) {
  const b = await api("GET", "/api/admin/bookings/" + id);
  const again = () => { const el = $(".content"); if (location.hash.startsWith("#bookings")) bookingsPage(el); else shell(); };
  const answers = Object.entries(b.answers || {});
  const act = (label, fn, cls) => ({ label, class: cls, run: async () => { try { await fn(); toast("Mis à jour."); again(); } catch (e) { toast(e.message, true); return false; } } });
  const actions = [];
  if (b.status === "confirmed") actions.push(act("Terminé", () => api("PATCH", "/api/admin/bookings/" + id, { status: "done" })), act("Absent", () => api("PATCH", "/api/admin/bookings/" + id, { status: "noshow" })), { label: "Déplacer", run: () => { moveDialog(b); } }, { label: "Annuler le RDV", class: "danger", run: () => { cancelDialog(b); } });
  else if (b.status === "pending_payment") actions.push({ label: "Marquer comme payé", class: "primary", run: async () => { if (!(await confirmBox("Marquer comme payé ?", `Confirmer la réception du paiement de ${b.name} pour « ${b.service.name} » le ${fmtShortDay(b.start)} ${fmtTime(b.start)}. Le client recevra la confirmation définitive.`, "Marquer payé", false))) return false; try { await api("POST", `/api/admin/bookings/${id}/paid`, {}); toast("Marqué comme payé : confirmation envoyée."); again(); } catch (e) { toast(e.message, true); return false; } } }, { label: "Déplacer", run: () => { moveDialog(b); } }, { label: "Annuler le RDV", class: "danger", run: () => { cancelDialog(b); } });
  else if (b.status !== "cancelled") actions.push(act("Rétablir", () => api("PATCH", "/api/admin/bookings/" + id, { status: "confirmed" })));
  if (b.late_payment) actions.unshift({ label: "Rétablir et marquer payé", class: "primary", run: async () => { if (!(await confirmBox("Rétablir ce rendez-vous et le marquer payé ?", `Le paiement de ${b.name} est arrivé après la libération du créneau du ${fmtShortDay(b.start)} ${fmtTime(b.start)}. Le rendez-vous sera rétabli puis marqué payé, et le client recevra la confirmation. Si le créneau a été repris entre-temps, l'opération sera refusée.`, "Rétablir et marquer payé", false))) return false; try { await api("POST", `/api/admin/bookings/${id}/restore-paid`, {}); toast("Rétabli et marqué comme payé."); again(); } catch (e) { toast(e.message, true); return false; } } });
  const notes = h("textarea", { name: "notes" }, b.notes);
  actions.push(act("Enregistrer les notes", () => api("PATCH", "/api/admin/bookings/" + id, { notes: notes.value })));
  modal(`${b.name} — ${b.ref}`, h("div", {}, h("p", {}, statusBadge(b.status)), b.late_payment ? h("div", { class: "notice warn", role: "status" }, icon("alert"), "Paiement reçu après l'expiration : le créneau avait été libéré. Vous pouvez rétablir le rendez-vous et le marquer payé.") : null, h("dl", {}, h("dt", {}, "Date"), h("dd", {}, fmtFull(b.start)), h("dt", {}, "Service"), h("dd", {}, b.service.name + ` (${b.service.duration_min} min)`),
    b.seats > 1 ? [h("dt", {}, "Places"), h("dd", {}, `${b.seats}` + (b.service.price_cents ? ` — total ${money(b.total_cents, b.service.currency)}` : ""))] : null,
    h("dt", {}, "E-mail"), h("dd", {}, h("a", { href: "mailto:" + b.email }, b.email)), h("dt", {}, "Téléphone"), h("dd", {}, b.phone || "—"), h("dt", {}, "Origine"), h("dd", {}, b.source),
    b.status === "pending_payment" ? [h("dt", {}, "Paiement"), h("dd", {}, b.payment_expires_at ? "Créneau libéré automatiquement le " + fmtShortDay(b.payment_expires_at) + " " + fmtTime(b.payment_expires_at) : "Sans expiration")] : b.paid_at ? [h("dt", {}, "Payé le"), h("dd", {}, fmtShortDay(b.paid_at) + " " + fmtTime(b.paid_at))] : null,
    b.visio_url ? [h("dt", {}, "Visio"), h("dd", {}, h("a", { href: b.visio_url, target: "_blank", rel: "noopener noreferrer" }, "Ouvrir la salle"))] : null,
    answers.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]), b.cancel_reason ? [h("dt", {}, "Motif d'annulation"), h("dd", {}, b.cancel_reason)] : null), field("Notes internes", notes)), actions);
}
function cancelDialog(b) {
  const reason = inp("reason", "", { placeholder: "Motif (communiqué au client)" }), notify = chk("notify", true, "Prévenir le client par e-mail");
  modal("Annuler ce rendez-vous ?", h("div", {}, field("Motif", reason), notify), [{ label: "Confirmer l'annulation", class: "danger", run: async () => { try { await api("POST", `/api/admin/bookings/${b.id}/cancel`, { reason: reason.value, notify: notify.querySelector("input").checked }); toast("Annulé."); shell(); } catch (e) { toast(e.message, true); return false; } } }]);
}
function moveDialog(b) {
  const box = h("div", {}), when = inp("w", toLocalInput(b.start), { type: "datetime-local" }), notify = chk("notify", true, "Prévenir le client par e-mail");
  let from = todayKey();
  const loadS = async () => { const r = await api("GET", `/api/admin/slots?serviceId=${b.service.id}&from=${from}&days=7`); mount(box, r.slots.length ? r.slots.map((s) => h("button", { class: "chip", on: { click: () => doMove(s.start) } }, fmtShortDay(s.start) + " " + fmtTime(s.start))) : h("p", { class: "muted" }, "Aucun créneau libre cette semaine."), h("div", {}, h("button", { class: "link", on: { click: () => { from = addDaysKey(from, 7); loadS(); } } }, "Semaine suivante →"))); };
  const doMove = async (start, force) => { try { await api("PATCH", "/api/admin/bookings/" + b.id, { start, force: !!force, notify: notify.querySelector("input").checked }); toast("Déplacé."); d.close(); shell(); } catch (e) { toast(e.message, true); } };
  const d = modal("Déplacer le rendez-vous", h("div", {}, h("h3", {}, "Créneaux libres"), box, h("h3", {}, "Ou choisir une heure précise"), field("Date et heure", when, "Ignore les horaires d'ouverture (jamais les conflits)."), h("button", { on: { click: () => doMove(fromLocalInput(when.value), true) } }, "Déplacer à cette heure"), notify));
  loadS();
}
async function newBooking(prefill) {
  const svc = sel("serviceId", SERVICES.filter((s) => s.active).map((s) => [s.id, `${s.name} (${s.duration_min} min)`]), SERVICES[0] && SERVICES[0].id);
  const when = inp("when", prefill ? toLocalInput(prefill) : "", { type: "datetime-local", required: true });
  const f = h("form", {}, field("Service", svc), field("Date et heure", when, "Saisie manuelle : horaires d'ouverture et délais ignorés, conflits refusés."),
    field("Nom", inp("name", "", { required: true })), field("E-mail", inp("email", "", { type: "email", required: true })), field("Téléphone", inp("phone")), field("Nombre de places", inp("seats", 1, { type: "number", min: 1 }), "Au-delà de 1 : service à places multiples."), field("Notes", h("textarea", { name: "notes" })), chk("notify", true, "Envoyer la confirmation par e-mail"));
  modal("Nouveau rendez-vous", f, [{ label: "Créer", class: "primary", run: async () => { try { const d = fd(f); await api("POST", "/api/admin/bookings", { serviceId: +d.serviceId, start: fromLocalInput(d.when), name: d.name, email: d.email, phone: d.phone, notes: d.notes, seats: +d.seats || 1, force: true, notify: !!d.notify }); toast("Créé."); shell(); } catch (e) { toast(e.message, true); return false; } } }]);
}

/* ---------- services ---------- */
async function servicesPage(el) {
  const tplBox = isAdmin() ? h("section", { id: "templates", "aria-labelledby": "tpl-h" }) : null;
  const listCard = h("div", { class: "card scroll" }, SERVICES.length ? h("table", {}, cap("Services"), h("thead", {}, h("tr", {}, ths(["Service", "Durée", "Prix", "Lieu", "Places", "Statut", ""]))), h("tbody", {}, SERVICES.map((s) => h("tr", {},
      h("td", {}, h("strong", {}, s.name), h("div", { class: "muted small" }, "/book/" + s.slug)), h("td", {}, s.duration_min + " min"), h("td", {}, money(s.price_cents, s.currency)), h("td", {}, LOC[s.location] + (s.visio_mode !== "none" ? " · " + s.visio_mode : "")), h("td", {}, s.capacity),
      h("td", {}, h("span", { class: "badge " + (s.active ? "confirmed" : "cancelled") }, s.active ? "Actif" : "Archivé")), h("td", { class: "right" }, h("button", { class: "link", "aria-label": "Modifier le service " + s.name, on: { click: () => serviceEditor(s) } }, "Modifier")))))) : h("p", { class: "muted" }, "Aucun service."));
  mount(el, h("div", { class: "bar" }, h("h1", {}, "Services"), h("button", { class: "primary", on: { click: () => serviceEditor() } }, "+ Nouveau service")), SERVICES.length ? [listCard, tplBox] : [tplBox, listCard]);
  if (tplBox) { try { await templatesCard(tplBox); const hh = tplBox.querySelector("h2"); if (hh) hh.id = "tpl-h"; } catch (e) { mount(tplBox); throw e; } }
}
/* État ouvert/fermé des sections de l'éditeur de service, gardé pour la session du navigateur. */
const SVC_KEY = "rdv-svc-open";
const svcOpen = () => { try { const v = JSON.parse(sessionStorage.getItem(SVC_KEY) || "null"); return v && typeof v === "object" ? v : { general: true }; } catch { return { general: true }; } };
/* Prix saisi dans l'unité de la devise (35,00), stocké en centimes (3500) comme avant. */
const toCents = (v) => Math.max(0, Math.round(parseFloat(String(v || "0").replace(",", ".")) * 100) || 0);
async function serviceEditor(s = null) {
  let G = null; try { G = (await api("GET", "/api/admin/settings")).settings; } catch {}
  const n = !s; s = s || { name: "", description: "", duration_min: 30, buffer_before: 0, buffer_after: 0, price_cents: 0, currency: "EUR", location: "onsite", location_detail: "", visio_mode: "none", visio_url: "", capacity: 1, max_seats: 1, require_all_resources: false, client_choice: false, min_notice_min: 120, max_days_ahead: 60, step_min: 0, slot_step: null, active: true, require_phone: false, color: "#2f6b4f", questions: [], resource_ids: [], payment_url: "", payment_note: "", deposit_cents: 0 };
  const qBox = h("div", {}); let qs = JSON.parse(JSON.stringify(s.questions));
  const drawQ = (focusIdx) => { mount(qBox, qs.map((q, i) => h("div", { class: "row", style: "margin-bottom:6px" }, h("input", { value: q.label, placeholder: "Question", "aria-label": `Question ${i + 1}`, on: { input: (e) => q.label = e.target.value } }),
    h("select", { "aria-label": `Type de la question ${i + 1}`, on: { change: (e) => { q.type = e.target.value; drawQ(); } } }, [["text", "Texte court"], ["textarea", "Texte long"], ["select", "Liste"]].map(([v, l]) => h("option", { value: v, selected: q.type === v }, l))),
    q.type === "select" ? h("input", { value: (q.options || []).join(", "), placeholder: "Choix, séparés par des virgules", "aria-label": `Choix de la question ${i + 1}, séparés par des virgules`, on: { input: (e) => q.options = e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } }) : null,
    h("label", { style: "font-weight:400;flex:0 0 auto" }, h("input", { type: "checkbox", checked: !!q.required, on: { change: (e) => q.required = e.target.checked } }), "Requise"), h("button", { type: "button", class: "link", "aria-label": `Retirer la question ${i + 1}`, on: { click: () => { qs.splice(i, 1); drawQ(); } } }, "Retirer"))),
    h("button", { type: "button", on: { click: () => { qs.push({ label: "", type: "text", required: false }); drawQ(qs.length - 1); } } }, "+ Ajouter une question")); if (focusIdx !== undefined) { const x = qBox.querySelectorAll("input[aria-label^='Question ']")[focusIdx]; if (x) x.focus(); } };
  drawQ();
  const eur = (c) => (c ? (c / 100).toFixed(2) : "0");
  const curOpts = [...new Set(["EUR", "CHF", "GBP", "USD", "CAD", s.currency])].map((c) => [c, c]);
  const stepNow = s.slot_step ?? (s.step_min || null);
  const stepOpts = [["", "Durée du service (défaut)"], ...[...new Set([5, 10, 15, 20, 30, 60, stepNow].filter((x) => x))].sort((x, y) => x - y).map((m) => [m, m + " min"])];
  const section = (id, title, ...kids) => {
    const d = h("details", { class: "svc-sec", open: !!svcOpen()[id], "data-sec": id }, h("summary", {}, title), h("div", { class: "svc-body" }, kids));
    d.addEventListener("toggle", () => { const st = svcOpen(); st[id] = d.open; try { sessionStorage.setItem(SVC_KEY, JSON.stringify(st)); } catch {} });
    return d;
  };
  const f = h("form", { on: { submit: (e) => e.preventDefault() } },
    section("general", "Général", field("Nom du service", inp("name", s.name, { required: true, maxLength: 100, autofocus: true })), field("Description", h("textarea", { name: "description" }, s.description)),
      h("div", { class: "row" }, field("Durée (min)", inp("duration_min", s.duration_min, { type: "number", min: 5, max: 720 })), field("Marge avant (min)", inp("buffer_before", s.buffer_before, { type: "number", min: 0 })), field("Marge après (min)", inp("buffer_after", s.buffer_after, { type: "number", min: 0 }))),
      h("div", { class: "row" }, field("Lieu", sel("location", Object.entries(LOC), s.location)), field("Précision du lieu", inp("location_detail", s.location_detail, { placeholder: "Adresse, consigne…" }))),
      h("div", { class: "row" }, field("Visioconférence", sel("visio_mode", [["none", "Aucune"], ["jitsi", "Salle Jitsi générée automatiquement"], ["link", "Lien fixe (Zoom, Meet, Teams…)"]], s.visio_mode)), field("Lien fixe (https)", inp("visio_url", s.visio_url, { type: "url" }))),
      field("Couleur", inp("color", s.color, { type: "color" })), chk("require_phone", s.require_phone, "Téléphone obligatoire"), chk("active", s.active, "Visible et réservable")),
    section("hours", "Horaires et places",
      h("div", { class: "row" }, field("Places par créneau", inp("capacity", s.capacity, { type: "number", min: 1 }), ">1 = atelier collectif"), field("Places max par réservation", inp("max_seats", s.max_seats ?? 1, { type: "number", min: 1 }), "1 = une place par réservation (défaut). Le prix total = prix × places.")),
      h("div", { class: "row" }, field("Délai minimal (min)", inp("min_notice_min", s.min_notice_min, { type: "number", min: 0 }), "Utilisé si le champ « Prévenance minimale » ci-dessous est vide."), field("Réservable jusqu'à (jours)", inp("max_days_ahead", s.max_days_ahead, { type: "number", min: 1 })), field("Pas des créneaux", sel("slot_step", stepOpts, stepNow ?? ""), "Intervalle entre deux heures de début proposées. Par défaut : la durée du service.")),
      h("h3", {}, "Politiques propres à ce service"), h("p", { class: "muted small" }, "Laissez vide pour appliquer le réglage global" + (G ? ` (annulation : ${G.cancel_limit_hours ? G.cancel_limit_hours + " h" : "aucune limite"} ; rappels : ${G.reminders.join(", ") || "aucun"} h)` : "") + "."),
      h("div", { class: "row" }, field("Annulation / report possibles jusqu'à (h avant)", inp("cancel_limit_hours", s.cancel_limit_hours ?? "", { type: "number", min: 0, max: 720, placeholder: "global" }), "0 = toujours possible."), field("Rappels (h avant, séparés par des virgules)", inp("reminder_hours", (s.reminder_hours || []).join(", "), { placeholder: "global" })), field("Prévenance minimale (h)", inp("min_notice_hours", s.min_notice_hours ?? "", { type: "number", min: 0, max: 720, placeholder: "délai minimal" }), "Refuse toute réservation à moins de N heures."))),
    section("payment", "Paiement",
      h("div", { class: "row" }, field("Prix", inp("price_eur", eur(s.price_cents), { type: "number", min: 0, step: "0.01", inputMode: "decimal" }), "En unité de la devise, ex. 35,00. 0 = gratuit. Information affichée : l'application ne traite aucun paiement."), field("Devise", sel("currency", curOpts, s.currency))),
      SETTINGS.payment_enabled ? null : h("div", { class: "notice warn" }, icon("alert"), "Le paiement par lien est désactivé pour l'instant : les champs ci-dessous ne servent pas tant qu'il n'est pas activé dans ", h("a", { href: "#payment" }, "Offre › Paiement"), "."),
      h("p", { class: "muted small" }, "L'application ne contient aucun code de fournisseur : collez ici le lien (Stripe, Mollie, PayPal, page de virement…)."),
      h("div", { class: "row" }, field("Lien de paiement (https ; vide = pas de paiement)", inp("payment_url", s.payment_url || "", { type: "url", placeholder: "https://…" })), field("Acompte", inp("deposit_eur", eur(s.deposit_cents), { type: "number", min: 0, step: "0.01", inputMode: "decimal" }), "0 = prix complet. Informatif : montré au client, jamais contrôlé.")),
      field("Instruction affichée au client", h("textarea", { name: "payment_note", maxLength: 1000, placeholder: "Texte par défaut si vide" }, s.payment_note || ""))),
    section("providers", "Prestataires",
      h("div", { role: "group", "aria-labelledby": "svc-res" }, lbl("Agendas concernés", "svc-res"), RESOURCES.map((r) => h("label", { style: "font-weight:400" }, h("input", { type: "checkbox", name: "res", value: r.id, checked: s.resource_ids.includes(r.id) }), r.name))), h("p", { class: "muted small" }, "Aucun coché = tous les agendas actifs."),
      chk("require_all_resources", s.require_all_resources, "Exiger TOUS les agendas cochés en même temps (ex. praticien + salle)"), h("p", { class: "muted small" }, "Décoché (défaut) : un seul agenda suffit, choisi selon la priorité de chaque agenda."),
      chk("client_choice", s.client_choice, "Le client choisit son prestataire"), h("p", { class: "muted small", id: "cc-help" }, "Désactivé (défaut) : l'agenda est attribué automatiquement. Activé : le client voit « Sans préférence » (attribution automatique) puis chaque agenda actif coché ci-dessus, avec sa photo et sa description (voir Agendas et horaires). Le nom de l'agenda est alors public. Incompatible avec « Exiger TOUS les agendas ».")),
    section("advanced", "Avancé",
      h("details", {}, h("summary", {}, t("am.svc_reminder")), h("p", { class: "muted small" }, t("am.svc_reminder_hint")), I18N.langs.map((l) => h("div", {}, h("h4", {}, l.name),
        field(t("am.subject"), inp("rt_subject_" + l.code, ((s.reminder_tpl || {})[l.code] || {}).subject || "", { maxLength: 200 })), field(t("am.body"), h("textarea", { name: "rt_body_" + l.code, rows: 5, maxLength: 5000 }, ((s.reminder_tpl || {})[l.code] || {}).body || ""))))),
      h("h3", {}, "Questions avant le rendez-vous"), qBox));
  { // les deux options s'excluent : l'une désactive l'autre, avec un message clair
    const ra = f.querySelector("[name=require_all_resources]"), cc = f.querySelector("[name=client_choice]"), help = f.querySelector("#cc-help");
    const sync = () => { cc.disabled = ra.checked; if (ra.checked) { cc.checked = false; help.textContent = "Indisponible tant que « Exiger TOUS les agendas » est coché : le choix du prestataire n'a pas de sens quand plusieurs agendas sont requis ensemble."; } else help.textContent = HELP_CC; };
    const HELP_CC = help.textContent; ra.addEventListener("change", sync); sync();
  }
  const save = async () => {
    if (!f.checkValidity()) { const bad = f.querySelector(":invalid"); const sec = bad && bad.closest("details.svc-sec"); if (sec) sec.open = true; f.reportValidity(); return false; }
    const d = fd(f); const body = { name: d.name, description: d.description, duration_min: +d.duration_min, buffer_before: +d.buffer_before, buffer_after: +d.buffer_after, price_cents: toCents(d.price_eur), currency: d.currency.toUpperCase(), capacity: +d.capacity, max_seats: +d.max_seats || 1, require_all_resources: !!d.require_all_resources, client_choice: !!d.client_choice && !d.require_all_resources,
      location: d.location, location_detail: d.location_detail, visio_mode: d.visio_mode, visio_url: d.visio_url, min_notice_min: +d.min_notice_min, cancel_limit_hours: d.cancel_limit_hours === "" ? null : +d.cancel_limit_hours, min_notice_hours: d.min_notice_hours === "" ? null : +d.min_notice_hours, reminder_hours: d.reminder_hours, max_days_ahead: +d.max_days_ahead, slot_step: d.slot_step === "" ? null : +d.slot_step, step_min: d.slot_step === "" ? 0 : +d.slot_step, color: d.color, require_phone: !!d.require_phone, active: !!d.active, payment_url: d.payment_url.trim(), payment_note: d.payment_note, deposit_cents: toCents(d.deposit_eur),
      reminder_tpl: Object.fromEntries(I18N.langs.map((l) => [l.code, { subject: d["rt_subject_" + l.code] || "", body: d["rt_body_" + l.code] || "" }])), resource_ids: [...f.querySelectorAll("[name=res]:checked")].map((x) => +x.value), questions: qs.filter((q) => q.label.trim()) };
    try { await api(n ? "POST" : "PATCH", n ? "/api/admin/services" : "/api/admin/services/" + s.id, body); toast("Enregistré."); shell(); } catch (e) { toast(e.message, true); return false; }
  };
  const acts = [{ label: "Enregistrer", class: "primary", run: save }];
  if (!n) acts.push({ label: "Supprimer / archiver", class: "danger", run: async () => { if (!(await confirmBox(`Supprimer le service « ${s.name} » ?`, "S'il a des rendez-vous, il sera archivé : plus réservable, mais ses rendez-vous restent consultables. Sinon il est supprimé définitivement.", "Supprimer ou archiver"))) return false; try { const r = await api("DELETE", "/api/admin/services/" + s.id); toast(r.archived ? "Archivé." : "Supprimé."); shell(); } catch (e) { toast(e.message, true); return false; } } });
  modal(n ? "Nouveau service" : s.name, f, acts);
}

/* ---------- agendas, horaires, indisponibilités ---------- */
async function resourcesPage(el) {
  const exc = (await api("GET", "/api/admin/exceptions")).items;
  mount(el, h("div", { class: "bar" }, h("h1", {}, "Agendas et horaires"), h("button", { class: "primary", on: { click: () => resourceEditor() } }, "+ Nouvel agenda")),
    h("p", { class: "muted" }, "Un agenda est une personne, une salle ou un équipement. Un rendez-vous occupe l'un de ses agendas ; deux services qui partagent un agenda ne se chevauchent jamais."),
    RESOURCES.map((r) => h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, r.name, " ", h("span", { class: "badge" }, { person: "personne", room: "salle", equipment: "matériel" }[r.kind]), r.active ? null : h("span", { class: "badge cancelled" }, "inactif")), h("button", { "aria-label": "Modifier l'agenda " + r.name, on: { click: () => resourceEditor(r) } }, "Modifier")),
      r.description ? h("p", { class: "muted small" }, r.description) : null,
      h("dl", {}, WD_ORDER.map((d) => [h("dt", {}, WD[d]), h("dd", {}, r.availability.filter((a) => a.weekday === d).map((a) => `${a.start}–${a.end}`).join(", ") || h("span", { class: "muted" }, "fermé"))])))),
    h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, "Indisponibilités (congés, absences)"), h("button", { on: { click: () => excEditor() } }, "+ Bloquer une période")),
      exc.length ? h("table", {}, h("tbody", {}, exc.map((x) => h("tr", {}, h("td", {}, fmtShortDay(x.start_ts) + " " + fmtTime(x.start_ts) + " → " + fmtShortDay(x.end_ts) + " " + fmtTime(x.end_ts)), h("td", {}, x.reason, h("div", { class: "muted small" }, x.resource_id ? (RESOURCES.find((r) => r.id === x.resource_id) || {}).name : "Tous les agendas")),
        h("td", { class: "right" }, h("button", { class: "link", "aria-label": `Retirer la période du ${fmtShortDay(x.start_ts)} ${fmtTime(x.start_ts)}${x.reason ? " (" + x.reason + ")" : ""}`, on: { click: () => run(async () => { await api("DELETE", "/api/admin/exceptions/" + x.id); resourcesPage(el); }) } }, "Retirer")))))) : h("p", { class: "muted" }, "Aucune période bloquée.")),
    h("div", { class: "card", id: "closures" }), isAdmin() ? h("div", { class: "card", id: "busy" }) : null);
  closuresCard($("#closures", el), U_YEAR());
  if (isAdmin()) busyCard($("#busy", el));
}
/* ---------- calendriers externes (occupation en lecture, ICS) ---------- */
const BUSY_FREQ = [[15, "15 minutes"], [30, "30 minutes"], [60, "1 heure"], [180, "3 heures"], [360, "6 heures"], [720, "12 heures"], [1440, "24 heures"]];
async function busyCard(el) {
  const B = await api("GET", "/api/admin/busy");
  const redraw = () => busyCard(el);
  const setting = (k, v) => run(async () => { await api("PUT", "/api/admin/settings", { [k]: v }); SETTINGS[k] = v; redraw(); });
  const statusOf = (c) => !c.last_attempt ? h("span", { class: "muted small" }, "Jamais synchronisé")
    : c.last_status === "error" ? h("span", { class: "badge cancelled" }, "Échec : " + (c.last_error || "erreur"))
    : h("span", { class: "badge done" }, c.last_status === "partial" ? "Partiel" : "OK");
  const rows = B.items.map((c) => h("tr", {},
    h("td", {}, h("b", {}, c.label), h("div", { class: "muted small" }, c.url_masked)),
    h("td", {}, c.resource_id ? (RESOURCES.find((r) => r.id === c.resource_id) || {}).name : "Tous les agendas", c.active ? null : h("div", { class: "muted small" }, "désactivé")),
    h("td", {}, statusOf(c), h("div", { class: "muted small" }, c.last_sync ? `${fmtShortDay(c.last_sync)} ${fmtTime(c.last_sync)} · ${c.last_count} événement(s)` : ""), c.stale ? h("div", { class: "notice warn" }, icon("alert"), "Cache périmé : dernière synchro réussie trop ancienne.") : null),
    h("td", { class: "right" },
      h("button", { class: "link", "aria-label": "Actualiser le calendrier " + c.label, on: { click: () => run(async () => { const r = await api("POST", `/api/admin/busy/calendars/${c.id}/sync`, {}); toast(r.last_status === "error" ? "Échec : " + r.last_error : "Synchronisé.", r.last_status === "error"); redraw(); }) } }, "Actualiser"), " ",
      h("button", { class: "link", "aria-label": (c.active ? "Désactiver" : "Activer") + " le calendrier " + c.label, on: { click: () => run(async () => { await api("PATCH", "/api/admin/busy/calendars/" + c.id, { active: !c.active }); redraw(); }) } }, c.active ? "Désactiver" : "Activer"), " ",
      h("button", { class: "link", "aria-label": "Supprimer le calendrier " + c.label, on: { click: async () => { if (await confirmBox(`Supprimer le calendrier externe « ${c.label} » ?`, "Ses événements ne bloqueront plus les créneaux de " + (c.resource_id ? "l'agenda concerné." : "vos agendas."), "Supprimer")) run(async () => { await api("DELETE", "/api/admin/busy/calendars/" + c.id); redraw(); }); } } }, "Supprimer"))));
  mount(el, h("div", { class: "bar" }, h("h2", {}, "Calendriers externes (occupation)"), B.enabled ? h("button", { on: { click: () => busyEditor(redraw) } }, "+ Ajouter") : null),
    h("p", { class: "muted" }, "Importe des calendriers au format ICS (lien d'abonnement, sans connexion OAuth) en lecture seule : les événements occupés bloquent les créneaux de l'agenda choisi, ou de tous les agendas. Le lien est chiffré et n'est plus jamais affiché."),
    B.stale ? h("div", { class: "notice warn" }, icon("alert"), `${B.stale} calendrier(s) externe(s) n'ont pas été synchronisés depuis plus de 3 fois la fréquence. Les derniers événements connus continuent de bloquer les créneaux ; les réservations ne sont pas bloquées.`) : null,
    h("div", { class: "row" },
      h("label", { style: "font-weight:400;display:flex;align-items:center" }, h("input", { type: "checkbox", checked: B.enabled, on: { change: (e) => setting("busy_enabled", e.target.checked) } }), "Activer l'import"),
      field("Actualisation", h("select", { on: { change: (e) => setting("busy_refresh_min", +e.target.value) } }, BUSY_FREQ.map(([v, l]) => h("option", { value: v, selected: v === B.refresh_min }, l)))),
      h("label", { style: "font-weight:400;display:flex;align-items:center" }, h("input", { type: "checkbox", checked: B.allow_private, on: { change: async (e) => { const cb = e.target; if (!cb.checked) return setting("busy_allow_private", false); cb.checked = false; if (await confirmBox("Autoriser les adresses privées et HTTP ?", "Le serveur pourra interroger votre réseau local (jamais les adresses de métadonnées cloud).", "Autoriser", false)) setting("busy_allow_private", true); } } }), "Autoriser les URL privées (réseau local, HTTP)")),
    B.items.length ? h("table", {}, h("tbody", {}, rows)) : h("p", { class: "muted" }, B.enabled ? "Aucun calendrier externe." : "Import désactivé."));
}
function busyEditor(done) {
  const out = h("div", { class: "muted small" });
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, field("Libellé", inp("label", "", { required: true, maxlength: 80 })), field("Adresse du calendrier (ICS / webcal)", inp("url", "", { type: "password", autocomplete: "off", required: true, placeholder: "https://…/calendrier.ics" }), "Elle sera chiffrée et masquée après enregistrement."),
    field("Bloque", sel("resource_id", [["", "Tous les agendas"], ...RESOURCES.map((r) => [r.id, r.name])], "")), out);
  const acts = [
    { label: "Tester", on: null, run: async () => { const d = fd(f); out.textContent = "Test en cours…"; try { const r = await api("POST", "/api/admin/busy/test", { url: d.url }); out.textContent = r.ok ? `Succès : ${r.events} événement(s) occupé(s) trouvé(s) (-1 à +120 jours).` : "Échec : " + r.error; } catch (e) { out.textContent = e.message; } return false; } },
    { label: "Enregistrer", class: "primary", run: async () => { const d = fd(f); try { await api("POST", "/api/admin/busy/calendars", { label: d.label, url: d.url, resource_id: d.resource_id || null }); toast("Ajouté."); done(); } catch (e) { toast(e.message, true); return false; } } },
  ];
  modal("Ajouter un calendrier externe", f, acts);
}
/** Description publique : zone de texte avec compteur (280 caractères). */
function descBox(v) {
  const ta = h("textarea", { name: "description", maxLength: 280, rows: 3 }, v), cnt = h("div", { class: "muted small", "aria-live": "polite" });
  const upd = () => { cnt.textContent = `${ta.value.length} / 280`; }; ta.addEventListener("input", upd); upd();
  return h("div", {}, ta, cnt);
}
/** Photo d'un agenda : envoi immédiat (indépendant du bouton Enregistrer), PNG/JPEG/WebP, 256 Ko et 1024 px au plus. */
function photoBox(r) {
  const OK = ["image/png", "image/jpeg", "image/webp"], box = h("div", { class: "logo-box" });
  const draw = (refocus) => {
    const input = h("input", { type: "file", accept: OK.join(","), class: "hidden", on: { change: () => { if (input.files[0]) send(input.files[0]); input.value = ""; } } });
    mount(box, h("div", { class: "rprev" },
      r.photo_url ? h("img", { class: "pav", src: r.photo_url, alt: "Photo actuelle", width: 44, height: 44 }) : h("span", { class: "pav", "aria-hidden": "true" }, initial(r.name || "?")),
      h("div", { class: "row fit" }, h("button", { type: "button", on: { click: () => input.click() } }, r.photo_url ? "Remplacer la photo" : "Choisir une photo"), r.photo_url ? h("button", { type: "button", class: "danger", on: { click: remove } }, "Retirer") : null), input),
      h("div", { class: "muted small" }, "PNG, JPEG ou WebP, 256 Ko et 1024 px maximum, affichée en rond (préférez une image carrée). Le SVG n'est pas accepté. Sans photo, les initiales sont montrées."));
    if (refocus) box.querySelector("button").focus();
  };
  const send = (file) => run(async () => {
    if (!OK.includes(file.type) && file.type) throw new Error(file.type === "image/svg+xml" ? "Les images SVG sont refusées (elles peuvent contenir du script)." : "Format non accepté : utilisez PNG, JPEG ou WebP.");
    if (file.size > 256 * 1024) throw new Error("Image trop lourde : 256 Ko maximum.");
    const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = () => rej(new Error("Lecture du fichier impossible.")); fr.readAsDataURL(file); });
    const x = await api("PUT", `/api/admin/resources/${r.id}/photo`, { data }); r.photo_url = x.photo_url; toast("Photo enregistrée."); draw(true);
  });
  const remove = () => run(async () => { await api("DELETE", `/api/admin/resources/${r.id}/photo`); r.photo_url = null; toast("Photo retirée."); draw(true); });
  draw();
  const lid = uid("lbl");
  return h("div", { role: "group", "aria-labelledby": lid }, lbl("Photo (facultative)", lid), box);
}
function resourceEditor(r = null) {
  const n = !r; r = r || { name: "", kind: "person", color: "#2f6b4f", active: true, priority: 0, availability: [{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "14:00", end: "18:00" }] };
  const av = JSON.parse(JSON.stringify(r.availability));
  const box = h("div", {});
  const draw = (focusSel) => { mount(box, WD_ORDER.map((d) => { let k = 0; const dn = WD[d].toLowerCase(); return h("div", { class: "hours" }, h("strong", {}, WD[d]), h("div", {}, av.map((a, i) => { if (a.weekday !== d) return null; k++; return h("div", { class: "range" }, h("input", { type: "time", value: a.start, "aria-label": `${WD[d]}, début de la plage ${k}`, on: { change: (e) => a.start = e.target.value } }), "→", h("input", { type: "time", value: a.end, "aria-label": `${WD[d]}, fin de la plage ${k}`, on: { change: (e) => a.end = e.target.value } }), h("button", { type: "button", class: "link", "aria-label": `Supprimer la plage ${k} du ${dn}`, on: { click: () => { av.splice(i, 1); draw(`[data-add="${d}"]`); } } }, "✕")); }),
    h("button", { type: "button", class: "link", "data-add": String(d), "aria-label": `Ajouter une plage le ${dn}`, on: { click: () => { av.push({ weekday: d, start: "09:00", end: "17:00" }); draw(`[aria-label="${WD[d]}, début de la plage ${k + 1}"]`); } } }, "+ plage"))); })); if (focusSel) { const x = box.querySelector(focusSel); if (x) x.focus(); } };
  draw();
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, h("div", { class: "row" }, field("Nom", inp("name", r.name, { required: true }), "Ce nom est public : il est montré aux clients quand un service leur laisse choisir leur prestataire, puis dans leurs confirmations et courriels."), field("Type", sel("kind", [["person", "Personne"], ["room", "Salle"], ["equipment", "Matériel"]], r.kind))), chk("active", r.active, "Actif"),
    field("Description publique (facultative)", descBox(r.description || ""), "Montrée sous le nom quand le client choisit son prestataire. 280 caractères au plus."), n ? h("p", { class: "muted small" }, "La photo pourra être ajoutée après l'enregistrement de l'agenda.") : photoBox(r), field("Priorité", inp("priority", r.priority ?? 0, { type: "number", min: 0, max: 10000 }), "Quand une seule ressource suffit : la plus petite valeur est choisie d'abord (à égalité : ordre d'affichage)."), h("h3", {}, "Horaires d'ouverture hebdomadaires"), box);
  const acts = [{ label: "Enregistrer", class: "primary", run: async () => { const d = fd(f); try { const body = { name: d.name, kind: d.kind, description: d.description || "", active: !!d.active, priority: +d.priority || 0, availability: av }; await api(n ? "POST" : "PATCH", n ? "/api/admin/resources" : "/api/admin/resources/" + r.id, body); toast("Enregistré."); shell(); } catch (e) { toast(e.message, true); return false; } } }];
  if (!n) acts.push({ label: "Supprimer", class: "danger", run: async () => { if (!(await confirmBox(`Supprimer l'agenda « ${r.name} » ?`, "Ses horaires sont supprimés et il est retiré des services qui l'utilisent. Le serveur refuse s'il reste des rendez-vous à venir sur cet agenda ou s'il est le dernier actif.", "Supprimer"))) return false; try { await api("DELETE", "/api/admin/resources/" + r.id); shell(); } catch (e) { toast(e.message, true); return false; } } });
  modal(n ? "Nouvel agenda" : r.name, f, acts);
}
/** Liste les rendez-vous en conflit (ils restent en place : à déplacer ou annuler à la main). */
const U_YEAR = () => parts(Date.now()).year;
function showConflicts(title, list, notified) {
  modal(title, h("div", {}, h("p", {}, `${list.length} rendez-vous existant(s) tombent sur cette fermeture. Ils n'ont pas été annulés.`, notified ? ` ${notified} client(s) prévenu(s) par courriel.` : " Aucun courriel envoyé."),
    h("div", { class: "scroll" }, h("table", {}, cap("Rendez-vous touchés"), h("thead", {}, h("tr", {}, ths(["Date", "Client", "Service", "Réf."]))),
      h("tbody", {}, list.map((x) => h("tr", {}, h("td", {}, fmtShortDay(x.start) + " " + fmtTime(x.start)), h("td", {}, x.name, h("div", { class: "muted small" }, x.email)), h("td", {}, x.service, x.closure ? h("div", { class: "muted small" }, x.closure) : null), h("td", {}, x.ref))))))), []);
}
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const dmFmt = (d, m) => `${d} ${MONTHS[m - 1]}`;
async function closuresCard(el, year, previewCountry) {
  const q = new URLSearchParams({ year }); if (previewCountry !== undefined) q.set("country", previewCountry);
  const C = await api("GET", "/api/admin/closures?" + q);
  const reopened = new Set(C.reopened);
  const redraw = (y, pc) => closuresCard(el, y, pc);
  const yearSel = h("select", { on: { change: (e) => redraw(+e.target.value, C.country) } }, [year - 1, year, year + 1].map((y) => h("option", { value: y, selected: y === year }, y)));
  const countrySel = h("select", { on: { change: (e) => redraw(year, e.target.value) } }, h("option", { value: "" }, "Aucun jour férié"), C.countries.map((c) => h("option", { value: c.code, selected: c.code === C.country }, `${c.code} — ${c.name}`)));
  const notify = h("input", { type: "checkbox" });
  const boxes = C.holidays.map((x) => { const cb = h("input", { type: "checkbox", checked: !reopened.has(x.id), value: x.id }); return [x, cb]; });
  const saveHol = () => run(async () => {
    const all = new Set(C.reopened); for (const [x, cb] of boxes) { if (cb.checked) all.delete(x.id); else all.add(x.id); }
    const r = await api("PUT", "/api/admin/closures/holidays", { country: C.country, reopened: [...all], notify: notify.checked });
    toast("Jours fériés enregistrés."); redraw(year, undefined); if (r.conflicts.length) showConflicts("Jours fériés", r.conflicts, r.notified);
  });
  const annual = C.annual.map((a) => h("tr", {}, h("td", {}, a.label), h("td", {}, `${dmFmt(a.start_day, a.start_month)} → ${dmFmt(a.end_day, a.end_month)}`), h("td", {}, h("label", { style: "font-weight:400" }, h("input", { type: "checkbox", checked: a.active, on: { change: (e) => run(async () => { const r = await api("PATCH", "/api/admin/closures/annual/" + a.id, { active: e.target.checked, notify: false }); redraw(year, undefined); if (r.conflicts.length) showConflicts("Fermeture réactivée", r.conflicts, 0); }) } }), " Active")),
    h("td", { class: "right" }, h("button", { class: "link", "aria-label": "Supprimer la fermeture annuelle " + a.label, on: { click: async () => { if (await confirmBox(`Supprimer la fermeture « ${a.label} » ?`, `Du ${dmFmt(a.start_day, a.start_month)} au ${dmFmt(a.end_day, a.end_month)} : ces dates redeviendront réservables chaque année. Les rendez-vous existants ne sont pas touchés.`, "Supprimer")) run(async () => { await api("DELETE", "/api/admin/closures/annual/" + a.id); redraw(year, undefined); }); } } }, "Supprimer"))));
  mount(el, h("div", { class: "bar" }, h("h2", {}, "Fermetures et jours fériés")),
    h("p", { class: "muted small" }, "Aucun créneau n'est proposé les jours fermés. Les rendez-vous déjà pris ne sont jamais supprimés : ils sont listés pour que vous les traitiez."),
    h("h3", {}, "Jours fériés"), h("div", { class: "row" }, field("Pays", countrySel), field("Année", yearSel)),
    C.holidays.length ? h("table", {}, h("tbody", {}, boxes.map(([x, cb]) => h("tr", {}, h("td", {}, h("label", { style: "font-weight:400" }, cb, " ", x.name)), h("td", {}, fmtDay(zoned(+x.date.slice(0, 4), +x.date.slice(5, 7), +x.date.slice(8), 12, 0))))))) : h("p", { class: "muted" }, "Aucun pays choisi."),
    h("p", { class: "muted small" }, "Case cochée = établissement fermé ce jour-là ; décochez un férié pour rester ouvert. Le pays est enregistré avec le bouton ci-dessous."),
    h("label", { style: "font-weight:400" }, notify, " Prévenir par courriel les clients touchés (désactivé par défaut ; rien n'est annulé)"),
    h("div", { class: "row fit", style: "margin-top:8px" }, h("button", { class: "primary", on: { click: () => { C.country = countrySel.value; saveHol(); } } }, "Enregistrer les jours fériés")),
    h("div", { class: "bar", style: "margin-top:20px" }, h("h3", {}, "Fermetures annuelles"), h("button", { on: { click: () => annualEditor(() => redraw(year, undefined)) } }, "+ Ajouter")),
    annual.length ? h("table", {}, h("tbody", {}, annual)) : h("p", { class: "muted" }, "Aucune fermeture annuelle (ex. 24 décembre → 2 janvier)."));
}
function annualEditor(done) {
  const dayIn = (name, v) => inp(name, v, { type: "number", min: 1, max: 31 }), monthSel = (name, v) => sel(name, MONTHS.map((m, i) => [i + 1, m]), v);
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, field("Libellé", inp("label", "", { required: true, maxLength: 80, placeholder: "Congés de fin d'année" })),
    h("div", { class: "row" }, field("Du (jour)", dayIn("start_day", 24)), field("Mois", monthSel("start_month", 12))), h("div", { class: "row" }, field("Au (jour)", dayIn("end_day", 2)), field("Mois", monthSel("end_month", 1))),
    h("p", { class: "muted small" }, "Se répète chaque année. Une fin antérieure au début (24 déc. → 2 janv.) chevauche le changement d'année."), chk("notify", false, "Prévenir par courriel les clients touchés (rien n'est annulé)"));
  modal("Nouvelle fermeture annuelle", f, [{ label: "Ajouter", class: "primary", run: async () => { const d = fd(f); try {
    const r = await api("POST", "/api/admin/closures/annual", { label: d.label, start_day: +d.start_day, start_month: +d.start_month, end_day: +d.end_day, end_month: +d.end_month, notify: !!d.notify });
    toast("Fermeture ajoutée."); done(); if (r.conflicts.length) showConflicts("Fermeture ajoutée", r.conflicts, r.notified);
  } catch (e) { toast(e.message, true); return false; } } }]);
}
function excEditor() {
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, field("Début", inp("start", "", { type: "datetime-local", required: true })), field("Fin", inp("end", "", { type: "datetime-local", required: true })), field("Agenda", sel("resource_id", [["", "Tous"], ...RESOURCES.map((r) => [r.id, r.name])], "")), field("Motif", inp("reason")), chk("notify", false, "Prévenir par courriel les clients dont le rendez-vous est touché (rien n'est annulé)"));
  modal("Bloquer une période", f, [{ label: "Bloquer", class: "primary", run: async () => { const d = fd(f); try { const r = await api("POST", "/api/admin/exceptions", { start: fromLocalInput(d.start), end: fromLocalInput(d.end), resource_id: d.resource_id || null, reason: d.reason, notify: !!d.notify }); toast("Période bloquée."); shell(); if (r.conflicts.length) showConflicts("Période bloquée", r.conflicts, r.notified); } catch (e) { toast(e.message, true); return false; } } }]);
}

/* ---------- personnalisation ---------- */
function payWebhookBox(pay) {
  const box = h("div", { style: "margin-top:12px" });
  const draw = (p, secret) => mount(box, h("h3", {}, "Webhook de confirmation (facultatif)"),
    h("p", { class: "muted small" }, "Permet à votre prestataire (ou un automate) de confirmer un paiement : POST " + p.webhook.url + " avec le corps JSON {\"ref\":\"<référence>\"}, l'en-tête X-Payment-Timestamp (secondes Unix) et X-Payment-Signature = HMAC-SHA256 hexadécimal de « <timestamp>.<corps brut> » avec le secret partagé. Tolérance 5 min, chaque signature n'est acceptée qu'une fois. Désactivé tant qu'aucun secret n'est généré."),
    secret ? h("div", { class: "notice" }, h("div", {}, h("strong", {}, "Secret (affiché une seule fois, copiez-le maintenant) :"), h("div", { class: "mono", style: "word-break:break-all;margin-top:6px" }, secret))) : null,
    h("p", {}, h("span", { class: "badge " + (p.webhook.active ? "confirmed" : "cancelled") }, p.webhook.configured ? (p.webhook.active ? "Actif" : "Secret généré (paiement désactivé)") : "Désactivé")),
    h("div", { class: "row fit" }, h("button", { type: "button", on: { click: async () => { if (p.webhook.configured && !(await confirmBox("Régénérer le secret du webhook de paiement ?", "L'ancien secret cesse de fonctionner immédiatement : mettez à jour votre prestataire ou votre automate avec le nouveau.", "Régénérer"))) return; try { const r = await api("POST", "/api/admin/payment/secret", {}); draw(r, r.secret); } catch (e) { toast(e.message, true); } } } }, p.webhook.configured ? "Régénérer le secret" : "Générer un secret"),
      p.webhook.configured ? h("button", { type: "button", class: "danger", on: { click: async () => { if (!(await confirmBox("Désactiver le webhook de paiement ?", "Les paiements ne seront plus confirmés automatiquement : il faudra marquer chaque réservation comme payée à la main.", "Désactiver"))) return; try { draw(await api("DELETE", "/api/admin/payment/secret")); } catch (e) { toast(e.message, true); } } } }, "Désactiver le webhook") : null));
  draw(pay);
  return box;
}
/* Logo : zone de dépôt (glisser-déposer, Parcourir, collage) avec aperçu ; l'envoi est immédiat, indépendant du bouton Enregistrer. */
function logoBox(meta, urlValue) {
  const OK = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  const box = h("div", { class: "logo-box" });
  const lid = uid("lbl");
  const draw = (m, refocus) => {
    const input = h("input", { type: "file", accept: OK.join(","), class: "hidden", on: { change: () => { if (input.files[0]) send(input.files[0]); input.value = ""; } } });
    // zone non interactive : les touches Entrée et Espace restent à leurs boutons (Parcourir, Remplacer, Retirer)
    const zone = h("div", { class: "drop", role: "group", "aria-labelledby": lid, on: {
      dragenter: (e) => { e.preventDefault(); zone.classList.add("over"); }, dragover: (e) => { e.preventDefault(); zone.classList.add("over"); },
      dragleave: () => zone.classList.remove("over"),
      drop: (e) => { e.preventDefault(); zone.classList.remove("over"); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) send(f); } } },
      m ? h("img", { class: "drop-prev", src: "/brand/logo?v=" + m.hash, alt: "Logo actuel" }) : null,
      h("div", { class: "drop-txt" }, m ? h("div", {}, h("b", {}, "Logo enregistré"), h("div", { class: "muted small" }, `${m.w} × ${m.h} px · ${Math.max(1, Math.round(m.size / 1024))} Ko`)) : h("div", {}, h("b", {}, "Déposez un logo ici"), h("div", { class: "muted small" }, "ou collez une image (Ctrl+V)"))),
      h("div", { class: "row fit" }, h("button", { type: "button", on: { click: () => input.click() } }, m ? "Remplacer" : "Parcourir"), m ? h("button", { type: "button", class: "danger", on: { click: remove } }, "Retirer") : null), input);
    mount(box, zone, h("div", { class: "muted small" }, "PNG, JPEG, WebP ou GIF, 512 Ko et 2048 px maximum. Le SVG n'est pas accepté. L'image n'est pas redimensionnée : fournissez-la à la bonne taille (hauteur affichée : 30 à 40 px)."));
    if (refocus) zone.querySelector("button").focus();
  };
  const send = (file) => run(async () => {
    if (!OK.includes(file.type) && file.type) throw new Error(file.type === "image/svg+xml" ? "Les images SVG sont refusées (elles peuvent contenir du script)." : "Format non reconnu : utilisez PNG, JPEG, WebP ou GIF.");
    if (file.size > 512 * 1024) throw new Error("Image trop lourde : 512 Ko maximum.");
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(new Error("Lecture du fichier impossible.")); r.readAsDataURL(file); });
    const r = await api("PUT", "/api/admin/brand/logo", { data }); toast("Logo enregistré."); draw(r.logo, true);
  });
  const remove = () => run(async () => { await api("DELETE", "/api/admin/brand/logo"); toast("Logo retiré."); draw(null, true); });
  const onPaste = (e) => { if (!box.isConnected) return document.removeEventListener("paste", onPaste); const f = [...(e.clipboardData ? e.clipboardData.files : [])][0]; if (f && f.type.startsWith("image/")) { e.preventDefault(); send(f); } };
  document.addEventListener("paste", onPaste);
  draw(meta);
  return h("div", {}, lbl("Logo", lid), box,
    h("details", { class: "logo-url", open: !!urlValue }, h("summary", {}, "ou indiquer l'adresse https d'un logo"), field("Logo (URL https)", inp("logo_url", urlValue, { type: "url" }), "Utilisée seulement si aucun logo n'est déposé ci-dessus.")));
}
/* Enregistrement de réglages. Un 409 avec « count » (rendez-vous à venir touchés par un changement de fuseau) demande une confirmation précise, puis renvoie la requête avec confirm:true. Renvoie null si l'administrateur renonce. */
async function putSettings(body) {
  try { return await api("PUT", "/api/admin/settings", body); }
  catch (e) {
    if (e.status !== 409 || !e.data || e.data.count === undefined || e.data.count === null) throw e;
    const n = Number(e.data.count) || 0;
    const what = body.tz ? `Le passage au fuseau horaire « ${body.tz} » concerne ${n} rendez-vous à venir.` : `Cette modification concerne ${n} rendez-vous à venir.`;
    const ok = await confirmBox(body.tz ? "Changer le fuseau horaire ?" : "Confirmer la modification ?", `${what} ${e.data.error ? e.data.error + " " : ""}Voulez-vous l'appliquer malgré tout ?`, body.tz ? "Changer le fuseau" : "Appliquer", false);
    if (!ok) return null;
    return api("PUT", "/api/admin/settings", { ...body, confirm: true });
  }
}
/* Page de réglages : formulaire d'une ou plusieurs cartes, un seul bouton Enregistrer, un titre unique. collect(d, s) renvoie le corps envoyé. */
function settingsForm(el, title, intro, s, cards, collect, after) {
  const f = h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => {
    const r = await putSettings(collect(fd(f), s)); if (!r) return;
    if (r.settings) SETTINGS = r.settings;
    toast("Réglages enregistrés."); if (after) after(); } ); } } }, cards, h("button", { class: "primary" }, "Enregistrer"));
  mount(el, h("h1", {}, title), intro ? h("p", { class: "muted" }, intro) : null, f);
  return f;
}
/* ---------- apparence : identité visuelle seulement ---------- */
async function settingsPage(el) {
  const { settings: s, logo_upload } = await api("GET", "/api/admin/settings");
  const colorIn = inp("brand_color", s.brand_color, { type: "color" }), colorWarn = h("div", { class: "small warnbox", role: "status" });
  const checkColor = () => {
    const c = contrastInfo(colorIn.value);
    if (!c || c.ok) return mount(colorWarn);
    const probs = []; if (c.textRatio < 4.5) probs.push(`le texte ${c.text} sur cette couleur n'atteint que ${fr1(c.textRatio)}:1`); if (c.inkRatio < 4.5) probs.push(`les liens et éléments colorés sur fond blanc n'atteignent que ${fr1(c.inkRatio)}:1`);
    mount(colorWarn, icon("alert"), `Contraste insuffisant (4,5:1 recommandé) : ${probs.join(" ; ")}. Votre choix n'est pas modifié ; une teinte plus foncée serait plus lisible.`);
  };
  colorIn.addEventListener("input", checkColor); colorIn.addEventListener("change", checkColor);
  const colorField = field("Couleur", h("div", {}, colorIn, colorWarn)); checkColor();
  settingsForm(el, "Apparence", "Logo, couleurs et textes affichés aux clients. Le paiement, la liste d'attente, le fuseau horaire et les rappels ont leur propre page (menus Offre et Système).", s, [
    h("div", { class: "card" }, h("h2", {}, "Marque"), h("div", { class: "row" }, field("Nom affiché", inp("brand_name", s.brand_name, { placeholder: APPINFO.name })), colorField),
      logoBox(logo_upload, s.logo_url), field("Phrase d'accroche", inp("tagline", s.tagline)), field("Texte de confirmation", h("textarea", { name: "confirm_text" }, s.confirm_text)),
      h("div", { class: "row" }, field("Pied de page", inp("footer", s.footer)), field("Lien des mentions légales", inp("legal_url", s.legal_url, { type: "url" }))), chk("show_powered_by", s.show_powered_by, "Afficher « Propulsé par Rdvisio » en bas de la page de réservation")),
    h("div", { class: "card" }, h("h2", {}, "Vocabulaire de votre métier"), h("p", { class: "muted small" }, "Remplace les mots employés dans les pages et les e-mails (client → patient, rendez-vous → consultation…)."),
      h("div", { class: "row" }, field("Votre client", inp("v_client", s.vocab.client)), field("Un rendez-vous", inp("v_appointment", s.vocab.appointment)), field("Vous", inp("v_provider", s.vocab.provider)))),
  ], (d) => ({ brand_name: d.brand_name, brand_color: d.brand_color, logo_url: d.logo_url, tagline: d.tagline, confirm_text: d.confirm_text, footer: d.footer, legal_url: d.legal_url,
    vocab: { client: d.v_client, appointment: d.v_appointment, provider: d.v_provider }, show_powered_by: !!d.show_powered_by }),
  () => { document.querySelector("link[href^='/theme.css']").href = "/theme.css?" + Date.now(); shell(); });
}
/* ---------- offre : paiement par lien externe ---------- */
async function paymentPage(el) {
  const [{ settings: s }, pay] = await Promise.all([api("GET", "/api/admin/settings"), api("GET", "/api/admin/payment")]);
  const on = chk("payment_enabled", s.payment_enabled, "Activer le paiement par lien externe (services dont un lien est renseigné)");
  const delay = inp("payment_expiry_min", s.payment_expiry_min, { type: "number", min: 0, max: 10080, disabled: !s.payment_enabled });
  on.querySelector("input").addEventListener("change", (e) => { delay.disabled = !e.target.checked; });
  settingsForm(el, "Paiement", "Désactivé par défaut. Le lien de paiement et l'acompte se règlent service par service (Offre › Services › Modifier › Paiement).", s, [
    h("div", { class: "card" }, h("h2", {}, "Paiement par lien externe"),
      h("p", { class: "muted small" }, "L'application ne contient aucune clé ni code de fournisseur de paiement et ne traite aucun paiement : le client reçoit le lien que vous avez saisi pour chaque service, et la réservation reste « en attente de paiement » jusqu'à ce que vous la marquiez payée (fiche du rendez-vous) ou qu'un webhook signé le fasse."),
      on, field("Délai avant libération du créneau (minutes, 0 = jamais)", delay, "Une réservation non payée dans ce délai est annulée et son créneau est proposé à la liste d'attente. Inactif tant que le paiement n'est pas activé."),
      payWebhookBox(pay)),
  ], (d) => { const b = { payment_enabled: !!d.payment_enabled }; if (d.payment_expiry_min !== undefined) b.payment_expiry_min = Math.max(0, +d.payment_expiry_min || 0); return b; });
}
/* ---------- offre : liste d'attente ---------- */
async function waitcfgPage(el) {
  const { settings: s } = await api("GET", "/api/admin/settings");
  const mode = sel("waitlist_mode", [["all", "Tous les inscrits sont prévenus (le premier qui réserve l'obtient)"], ["first", "Premier inscrit d'abord (place retenue pour lui)"]], s.waitlist_mode);
  const hold = inp("waitlist_hold_hours", s.waitlist_hold_hours, { type: "number", min: 1, max: 720 });
  settingsForm(el, "Réglages de la liste d'attente", "Les inscriptions elles-mêmes se suivent dans Activité › Liste d'attente.", s, [
    h("div", { class: "card" }, h("h2", {}, "Liste d'attente"), chk("waitlist_enabled", s.waitlist_enabled, "Liste d'attente proposée aux clients quand un créneau est complet"),
      h("div", { class: "row" }, field("Attribution d'une place libérée", mode), field("Durée de maintien (heures)", hold, "Mode « premier inscrit » : passé ce délai, la place est proposée au suivant."))),
  ], (d) => ({ waitlist_enabled: !!d.waitlist_enabled, waitlist_mode: d.waitlist_mode, waitlist_hold_hours: +d.waitlist_hold_hours || 24 }));
}
/* ---------- système : fonctionnement (langue, fuseau, rappels, anti-abus), état de l'instance, flux iCal ---------- */
async function opsPage(el) {
  const [{ settings: s, env, ical_url }, loc] = await Promise.all([api("GET", "/api/admin/settings"), api("GET", "/api/admin/locales")]);
  const f = settingsForm(el, "Fonctionnement", "Langue, fuseau horaire, rappels et limites. Ces réglages s'appliquent à toute l'instance.", s, [
    h("div", { class: "card" }, h("h2", {}, "Langue et heure"), h("div", { class: "row" }, field(t("am.language_setting"), sel("locale", loc.langs.map((l) => [l.code, l.name]), s.locale)), field("Fuseau horaire", inp("tz", s.tz, { list: "tzs" }), "Les horaires d'ouverture et les rendez-vous sont lus dans ce fuseau.")),
      h("datalist", { id: "tzs" }, (Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : []).map((z) => h("option", { value: z })))),
    h("div", { class: "card" }, h("h2", {}, "Rappels et annulation"), h("div", { class: "row" }, field("Rappels (heures avant, séparées par des virgules)", inp("reminders", s.reminders.join(", "))), field("Annulation libre jusqu'à (h avant, 0 = toujours)", inp("cancel_limit_hours", s.cancel_limit_hours, { type: "number", min: 0 }))),
      field("Recevoir une copie de chaque réservation à", inp("notify_email", s.notify_email, { type: "email" }))),
    h("div", { class: "card" }, h("h2", {}, "Réservation en ligne"), chk("public_enabled", s.public_enabled, "Réservations en ligne ouvertes"),
      h("div", { class: "row" }, field("Réservations max / heure / adresse IP", inp("rate", s.booking_rate_per_hour, { type: "number", min: 1 })), field("Rendez-vous à venir max / e-mail", inp("max_open", s.max_open_per_email, { type: "number", min: 1 })), field("Serveur Jitsi", inp("jitsi_url", s.jitsi_url, { type: "url" }), "meet.jit.si par défaut ; mettez votre instance pour garder les échanges chez vous."))),
  ], (d) => ({ locale: d.locale, tz: d.tz, reminders: d.reminders.split(",").map((x) => parseInt(x)).filter((x) => x > 0), cancel_limit_hours: +d.cancel_limit_hours, notify_email: d.notify_email,
    public_enabled: !!d.public_enabled, booking_rate_per_hour: +d.rate, max_open_per_email: +d.max_open, jitsi_url: d.jitsi_url }), () => opsPage(el));
  f.after(
    h("div", { class: "card" }, h("h2", {}, "État de l'instance"), h("dl", {}, h("dt", {}, "Adresse publique"), h("dd", {}, env.public_url), h("dt", {}, "E-mails (SMTP)"), h("dd", {}, env.smtp ? (env.smtp === "ui" ? "configuré dans l'interface" : "configuré par variable d'environnement") : "non configuré"), h("dt", {}, "SSO (OIDC)"), h("dd", {}, env.oidc || "non configuré"),
      h("dt", {}, "Serveur MCP"), h("dd", {}, env.mcp ? env.public_url + "/mcp" : "désactivé"), h("dt", {}, "Webhooks"), h("dd", {}, env.webhooks ? "activés" : "désactivés (carte « Réglages des intégrations » de la page Intégrations)"), h("dt", {}, "Envoi SIEM"), h("dd", {}, env.siem ? "actif" : "inactif"),
      h("dt", {}, "Sauvegarde"), h("dd", {}, env.backup_auto ? "quotidienne" + (env.backup_encrypted ? ", chiffrée" : ", non chiffrée (définissez BACKUP_KEY)") : "désactivée"), h("dt", {}, "Conservation"), h("dd", {}, `audit ${env.retention.audit_days} j, adresses IP ${env.retention.ip_days} j`)),
      h("a", { class: "btn", href: "#email" }, icon("mail"), "Configurer les courriels")),
    h("div", { class: "card" }, h("h2", {}, "Flux d'agenda (iCalendar)"), h("p", { class: "muted small" }, "Abonnez Google Agenda, Outlook ou Apple Calendar à cette adresse (lecture seule). Elle contient les rendez-vous confirmés des 4 prochains mois, sans nom de client."),
      ical_url ? h("pre", {}, ical_url) : h("p", { class: "muted" }, "Aucun flux généré."), h("button", { type: "button", on: { click: async () => { if (!ical_url || await confirmBox("Régénérer l'adresse du flux iCalendar ?", "L'ancienne adresse cesse de fonctionner : les agendas qui y sont abonnés (Google Agenda, Outlook, Apple Calendar) devront être mis à jour avec la nouvelle.", "Régénérer")) run(async () => { await api("POST", "/api/admin/settings/ical", {}); opsPage(el); }); } } }, ical_url ? "Régénérer l'adresse" : "Générer l'adresse")));
}
/* ---------- modèles métier (page Services) ---------- */
async function applyTemplate(t) {
  const go = async (confirm) => { const r = await api("POST", `/api/admin/templates/${t.id}/apply`, confirm ? { confirm: true } : {}); toast(`${r.created} service(s) créé(s).`); shell(); };
  try { await go(false); }
  catch (e) {
    if (e.status !== 409 || !e.data || !Array.isArray(e.data.items)) throw e;
    const items = e.data.items.map((x) => (x && typeof x === "object" ? [x.kind || x.type, x.name || x.label].filter(Boolean).join(" : ") || JSON.stringify(x) : String(x)));
    if (await confirmBox(`Appliquer le modèle « ${t.name} » ?`, `${items.length} élément(s) seront créés. ${e.data.error ? e.data.error + " " : ""}Vos services existants sont conservés. Le vocabulaire de votre métier peut être modifié.`, "Appliquer le modèle", false, items)) await go(true);
  }
}
async function templatesCard(el) {
  const tpl = await api("GET", "/api/admin/templates");
  mount(el, h("h2", {}, "Modèles métier"), h("p", { class: "muted small" }, "Partez d'un exemple prêt à l'emploi : il crée des services (et des agendas si besoin). Une confirmation liste ce qui sera créé."),
    h("div", { class: "grid cols2" }, tpl.items.map((x) => h("div", { class: "card" }, h("strong", {}, x.name), h("p", { class: "muted small" }, x.description), h("p", { class: "small" }, x.services.join(" · ")),
      h("button", { type: "button", "aria-label": "Appliquer le modèle " + x.name, on: { click: () => run(() => applyTemplate(x)) } }, "Appliquer ce modèle")))));
}


/* ---------- données personnelles (RGPD) ---------- */
async function privacyPage(el) {
  const { settings: s } = await api("GET", "/api/admin/settings");
  const f = h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => {
    const d = fd(f);
    await api("PUT", "/api/admin/settings", { rgpd_purge_days: +d.purge || 0, rgpd_anonymize: !!d.anonymize, rgpd_ip_days: +d.ip || 0, rgpd_waitlist_days: +d.wl || 0, rgpd_self_erase: !!d.self });
    toast("Réglages enregistrés.");
  }); } } },
    h("div", { class: "card" }, h("h2", {}, "Conservation des données"),
      h("p", { class: "muted small" }, "Tout est désactivé par défaut. La purge s'exécute chaque jour ; chaque exécution qui efface des lignes est inscrite au journal d'audit (nombre de lignes uniquement)."),
      h("div", { class: "row" }, field("Purger les rendez-vous terminés ou annulés après (jours)", inp("purge", s.rgpd_purge_days, { type: "number", min: 0, max: 3650 }), "0 = jamais ; sinon de 30 à 3650."),
        field("Purger l'adresse IP des réservations après (jours)", inp("ip", s.rgpd_ip_days, { type: "number", min: 0, max: 3650 }), "0 = jamais."),
        field("Purger la liste d'attente après (jours)", inp("wl", s.rgpd_waitlist_days, { type: "number", min: 0, max: 3650 }), "0 = jamais.")),
      chk("anonymize", s.rgpd_anonymize, "Anonymiser au lieu de supprimer (garde date, service, statut et prix pour les statistiques ; efface nom, e-mail, téléphone, notes, réponses, IP et rend les liens de gestion inopérants)"),
      chk("self", s.rgpd_self_erase, "Proposer « Supprimer mes données » sur la page de gestion du rendez-vous (réservations passées ou annulées uniquement)"),
      h("p", { class: "muted small" }, "Les courriels en file ou archivés liés aux rendez-vous purgés sont supprimés avec eux.")),
    h("button", { class: "primary" }, "Enregistrer"));
  const out = h("div", {});
  const q = h("input", { type: "email", placeholder: "adresse.client@exemple.fr", "aria-label": "E-mail de la personne" });
  const search = () => run(async () => {
    const email = q.value.trim();
    if (!email) return;
    const r = await api("GET", "/api/admin/rgpd/person?email=" + encodeURIComponent(email));
    const owner = ME.role === "owner";
    mount(out, h("div", { class: "card" }, h("h3", {}, r.email),
      h("p", {}, `${r.bookings} rendez-vous (dont ${r.upcoming} à venir confirmés), ${r.waitlist} entrée(s) de liste d'attente, ${r.mails} courriel(s) liés.`),
      r.items.length ? h("ul", { class: "small" }, r.items.map((b) => h("li", {}, `${b.ref} — ${fmtFull(b.start)} — ${b.service || "?"} — ${STATUS[b.status] || b.status}`))) : null,
      h("div", { class: "row fit" },
        h("button", { on: { click: () => run(async () => {
          const data = await api("GET", "/api/admin/rgpd/export?email=" + encodeURIComponent(r.email));
          const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })), download: "donnees-personnelles.json" });
          document.body.append(a); a.click(); a.remove();
        }) } }, icon("download"), "Exporter (JSON)"),
        owner ? h("button", { class: "danger", on: { click: () => eraseDialog(r) } }, icon("x"), s.rgpd_anonymize ? "Anonymiser" : "Effacer") : h("span", { class: "muted small" }, "L'effacement est réservé aux propriétaires.")),
      r.upcoming ? notice("Des rendez-vous à venir sont encore confirmés : annulez-les avant d'effacer.", "warn") : null));
  });
  function eraseDialog(r) {
    const conf = h("input", { placeholder: r.email, autocomplete: "off" });
    modal(s.rgpd_anonymize ? "Anonymiser cette personne" : "Effacer cette personne", h("div", {},
      h("p", {}, `Action irréversible : ${r.bookings} rendez-vous, ${r.waitlist} entrée(s) d'attente et les courriels liés seront ${s.rgpd_anonymize ? "anonymisés ou supprimés" : "supprimés"}.`),
      field("Pour confirmer, tapez l'adresse e-mail : " + r.email, conf)),
      [{ label: "Confirmer", class: "danger", run: async () => {
        if (conf.value.trim().toLowerCase() !== r.email) { toast("L'adresse saisie ne correspond pas.", true); return false; }
        try { const x = await api("POST", "/api/admin/rgpd/erase", { email: r.email, confirm_email: conf.value }); toast(`${x.total} ligne(s) traitée(s).`); mount(out); } catch (e) { toast(e.message, true); return false; }
      } }]);
  }
  mount(el, h("h1", {}, "Données personnelles"), f,
    h("div", { class: "card" }, h("h2", {}, "Chercher une personne"),
      h("form", { class: "row fit", on: { submit: (e) => { e.preventDefault(); search(); } } }, q, h("button", { class: "primary" }, "Rechercher")), out));
}

/* ---------- courriels (SMTP) ---------- */
const SMTP_PRESETS = {
  gmail: { label: "Gmail / Google Workspace", host: "smtp.gmail.com", port: 465, secure: "tls", help: "Utilisez un mot de passe d'application : compte Google → Sécurité → Validation en 2 étapes → Mots de passe des applications. L'identifiant est votre adresse Gmail complète." },
  resend: { label: "Resend", host: "smtp.resend.com", port: 465, secure: "tls", user: "resend", help: "L'identifiant est « resend », le mot de passe est votre clé API. L'expéditeur doit appartenir à un domaine vérifié chez Resend." },
  brevo: { label: "Brevo", host: "smtp-relay.brevo.com", port: 587, secure: "starttls", help: "Identifiant et clé SMTP dans Brevo → SMTP et API." },
  ovh: { label: "OVH / MX Plan", host: "ssl0.ovh.net", port: 465, secure: "tls", help: "Identifiant : l'adresse complète de la boîte ; mot de passe de la boîte." },
  other: { label: "Autre serveur", host: "", port: 587, secure: "starttls", help: "Port 465 = TLS direct, 587 = STARTTLS. Évitez « aucun » hors réseau de confiance." },
};
async function emailPage(el) {
  const [cur, ob] = await Promise.all([api("GET", "/api/admin/smtp"), api("GET", "/api/admin/outbox")]);
  const helpBox = h("p", { class: "muted small" }, "Choisissez votre fournisseur pour pré-remplir les champs.");
  const f = h("form", { on: { submit: (e) => e.preventDefault() } },
    h("div", { class: "chips-row" }, Object.entries(SMTP_PRESETS).map(([k, p]) => h("button", { type: "button", class: "ghost", style: "border:1px solid var(--line-strong)", on: { click: () => { f.host.value = p.host; f.port.value = p.port; f.secure.value = p.secure; if (p.user) f.user.value = p.user; mount(helpBox, p.help); } } }, p.label))),
    helpBox,
    h("div", { class: "row" }, field("Serveur", inp("host", cur.host || "", { required: true, placeholder: "smtp.example.org" })), field("Port", inp("port", cur.port || 465, { type: "number", min: 1, max: 65535 })), field("Sécurité", sel("secure", [["tls", "TLS direct (465)"], ["starttls", "STARTTLS (587)"], ["none", "Aucune (réseau de confiance)"]], cur.secure || "tls"))),
    h("div", { class: "row" }, field("Identifiant", inp("user", cur.user || "", { autocomplete: "off" })), field("Mot de passe", inp("password", "", { type: "password", autocomplete: "new-password", placeholder: cur.has_password ? "•••••••• (inchangé)" : "" }), "Chiffré (AES-256-GCM) dans la base, jamais réaffiché.")),
    field("Expéditeur", inp("from", cur.from || "", { placeholder: `${APPINFO.name} <rdv@example.org>` }), "Adresse qui apparaît chez vos clients. Avec Gmail, elle doit être l'adresse du compte."),
    h("div", { class: "row fit", style: "margin-top:16px" }, h("button", { class: "primary", on: { click: () => run(async () => {
      const d = fd(f); const r = await api("PUT", "/api/admin/smtp", { host: d.host, port: +d.port, secure: d.secure, user: d.user, password: d.password, from: d.from });
      APPINFO.smtp = true; toast(r.requeued ? `Enregistré. ${r.requeued} message(s) en attente repartent.` : "Enregistré."); emailPage(el);
    }) } }, icon("check"), "Enregistrer"), cur.source ? h("button", { on: { click: async () => { if (await confirmBox("Retirer la configuration SMTP ?", `Le serveur « ${cur.host || "SMTP"} » enregistré ici est supprimé, avec son mot de passe. Si une configuration par variable d'environnement existe, elle reprend la main ; sinon plus aucun courriel n'est envoyé.`, "Retirer")) run(async () => { await api("DELETE", "/api/admin/smtp"); emailPage(el); }); } } }, "Retirer") : null));
  const res = h("div", {});
  const test = h("form", { class: "row end", on: { submit: (e) => { e.preventDefault(); run(async () => {
    mount(res, h("p", { class: "muted" }, "Envoi en cours…")); const r = await api("POST", "/api/admin/smtp/test", { to: test.to.value });
    mount(res, r.ok ? h("div", { class: "notice ok" }, icon("check"), `Message envoyé à ${r.to}. Vérifiez la boîte de réception (et les indésirables).`) : h("div", { class: "notice err" }, icon("alert"), r.error));
  }); } } }, field("Envoyer un message de test à", inp("to", ME.email, { type: "email", required: true })), h("button", { class: "primary", disabled: !cur.source }, icon("mail"), "Tester"));
  mount(el, pageHead("Courriels (SMTP)", "Confirmations, rappels et annulations partent par ce serveur SMTP."),
    h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, "Serveur d'envoi"), cur.source ? h("span", { class: "badge ok" }, icon("check"), cur.source === "ui" ? "Configuré ici" : "Configuré par variable d'environnement") : h("span", { class: "badge pending" }, "Non configuré")), f),
    h("div", { class: "card" }, h("h2", {}, "Tester"), test, res),
    h("div", { class: "card" }, h("h2", {}, "File d'envoi"), ob.items.length ? h("div", { class: "scroll" }, h("table", {}, cap("File d'envoi des courriels"), h("thead", {}, h("tr", {}, ths(["Date", "Destinataire", "Objet", "Statut"]))), h("tbody", {}, ob.items.slice(0, 15).map((m) => h("tr", {}, h("td", {}, fmtShortDay(m.created_at) + " " + fmtTime(m.created_at)), h("td", {}, m.to_addr), h("td", {}, m.subject), h("td", {}, h("span", { class: "badge " + m.status }, m.status), m.last_error ? h("div", { class: "muted small" }, m.last_error) : null)))))) : h("div", { class: "empty" }, icon("inbox"), h("span", {}, "Aucun message pour l'instant."))));
}

/* ---------- accès : fournisseurs de connexion ---------- */
async function accessPage(el) {
  const v = await api("GET", "/api/admin/sso");
  const copyRow = (label, value) => h("div", {}, lbl(label), h("div", { class: "row fit mid" }, h("code", {}, value), h("button", { type: "button", class: "ghost", "aria-label": "Copier : " + label, on: { click: () => { navigator.clipboard.writeText(value); toast("Copié."); } } }, icon("copy"), "Copier")));
  const srcBadge = (p) => !p.source ? h("span", { class: "badge pending" }, "Non configuré") : p.enabled ? h("span", { class: "badge ok" }, p.source === "env" ? "Actif (variables d'environnement)" : "Actif") : h("span", { class: "badge" }, "Désactivé");
  const results = {};
  const testBox = (id) => (results[id] = h("div", {}));
  const runTest = (id) => run(async () => {
    mount(results[id], h("p", { class: "muted" }, "Vérification…"));
    const r = await api("POST", `/api/admin/sso/${id}/test`, {});
    mount(results[id], h("ul", { class: "checks" }, r.checks.map((x) => h("li", { class: x.ok ? "ok" : "ko" }, h("b", {}, (x.ok ? "✓ " : "✗ ") + x.label), x.detail ? h("div", { class: "muted small" }, x.detail) : null))), h("p", { class: "muted small" }, r.note));
  });
  const roleOpts = [["none", "Aucun accès (un administrateur ouvre chaque compte)"], ["staff", "Équipe"]];

  const fo = h("form", { on: { submit: (e) => e.preventDefault() } },
    h("div", { class: "row" }, field("Libellé du bouton", inp("label", v.oidc.label, { placeholder: "Connexion SSO", maxLength: 40 })), field("URL de l'émetteur (issuer)", inp("issuer", v.oidc.issuer, { placeholder: "https://auth.example.org/application/o/rdv/" }), "Authentik, Keycloak, Entra, Zitadel… tout fournisseur OpenID Connect.")),
    h("div", { class: "row" }, field("Identifiant client", inp("client_id", v.oidc.client_id, { autocomplete: "off" })), field("Secret client", inp("client_secret", "", { type: "password", autocomplete: "new-password", placeholder: v.oidc.has_secret ? "•••••••• (inchangé)" : "" }), "Chiffré dans la base, jamais réaffiché.")),
    h("div", { class: "row" }, field("Groupe administrateurs", inp("admin_group", v.oidc.admin_group)), field("Groupe équipe", inp("staff_group", v.oidc.staff_group)), field("Claim des groupes", inp("groups_claim", v.oidc.groups_claim))),
    h("div", { class: "row" }, field("Rôle sans groupe", sel("default_role", roleOpts, v.oidc.default_role), "Appliqué à toute personne reconnue par le fournisseur mais absente des groupes."), field("Scopes", inp("scopes", v.oidc.scopes))),
    chk("enabled", v.oidc.enabled, "Activer ce fournisseur"));
  const fg = h("form", { on: { submit: (e) => e.preventDefault() } },
    h("div", { class: "row" }, field("Identifiant client", inp("client_id", v.google.client_id, { autocomplete: "off", placeholder: "123…apps.googleusercontent.com" })), field("Secret client", inp("client_secret", "", { type: "password", autocomplete: "new-password", placeholder: v.google.has_secret ? "•••••••• (inchangé)" : "" }), "Chiffré dans la base, jamais réaffiché.")),
    h("div", { class: "row" }, field("Domaines autorisés", inp("domains", v.google.domains.join(", "), { placeholder: "gmail.com, mon-entreprise.fr" }), "Séparés par des virgules. Adresse Gmail ou domaine Google Workspace."), field("Rôle des comptes autorisés", sel("default_role", roleOpts, v.google.default_role), "Google ne donne jamais le rôle administrateur : promouvez ensuite le compte dans Équipe.")),
    chk("enabled", v.google.enabled, "Activer la connexion Google"));
  const collect = (f) => { const d = fd(f); d.enabled = f.enabled.checked; return d; };
  const saveBtn = (build, after) => h("button", { class: "primary", on: { click: () => run(async () => { await api("PUT", "/api/admin/sso", build()); toast("Enregistré."); accessPage(el); }) } }, icon("check"), "Enregistrer");
  const gen = h("form", { on: { submit: (e) => e.preventDefault() } },
    chk("allow_unverified_email", v.allow_unverified_email, "Accepter les adresses e-mail non vérifiées par le fournisseur"),
    h("p", { class: "muted small" }, "À activer seulement si votre fournisseur de confiance ne marque pas les adresses comme vérifiées (cas fréquent d'Authentik). Ne s'applique jamais à Google."),
    chk("require_provider_mfa", v.require_provider_mfa, "Exiger que le fournisseur ait imposé une double authentification"),
    h("p", { class: "muted small" }, "Refuse la connexion si le fournisseur ne signale pas de seconde étape (claim « amr »). Vérifiez que votre fournisseur l'envoie avant d'activer, sinon plus personne n'entrera par ce biais. Ne s'applique qu'au fournisseur OpenID Connect."),
    h("div", { class: "row fit", style: "margin-top:12px" }, h("button", { class: "primary", on: { click: () => run(async () => { await api("PUT", "/api/admin/sso", { allow_unverified_email: gen.allow_unverified_email.checked, require_provider_mfa: gen.require_provider_mfa.checked }); toast("Enregistré."); accessPage(el); }) } }, icon("check"), "Enregistrer")));
  const del = (id, lab) => (id === "oidc" ? v.oidc : v.google).source === "ui" ? h("button", { on: { click: async () => { if (await confirmBox(`Retirer la configuration ${lab} ?`, `La configuration enregistrée ici (dont le secret client) est supprimée : plus personne ne pourra se connecter par ${lab}. Le compte local reste disponible.`, "Retirer")) run(async () => { await api("DELETE", `/api/admin/sso/${id}`); accessPage(el); }); } } }, "Retirer") : null;

  mount(el, pageHead("Accès (SSO)", "Comment les membres de l'équipe se connectent à l'administration."),
    h("div", { class: "notice ok" }, "Le compte local (e-mail et mot de passe) reste toujours disponible. Les clients qui réservent n'ont pas de compte."),
    h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, "OpenID Connect"), srcBadge(v.oidc)), 
      v.oidc.source === "env" ? h("p", { class: "muted small" }, "Cette configuration vient des variables d'environnement. Enregistrer ici la remplace ; « Retirer » la restaure.") : null,
      copyRow("Adresse de retour à déclarer chez le fournisseur", v.redirect_uris.oidc), fo,
      h("div", { class: "row fit", style: "margin-top:16px" }, saveBtn(() => ({ oidc: collect(fo) })), h("button", { on: { click: () => runTest("oidc") } }, "Tester la configuration"), del("oidc", "OpenID Connect")), testBox("oidc")),
    h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, "Google"), srcBadge(v.google)),
      h("p", { class: "muted small" }, "Créez un identifiant OAuth « Application Web » dans la console Google Cloud (API et services → Identifiants), puis déclarez l'adresse de retour ci-dessous."),
      copyRow("Adresse de retour à déclarer dans Google Cloud", v.redirect_uris.google), fg,
      h("div", { class: "row fit", style: "margin-top:16px" }, saveBtn(() => ({ google: collect(fg) })), h("button", { on: { click: () => runTest("google") } }, "Tester la configuration"), del("google", "Google")), testBox("google")),
    h("div", { class: "card" }, h("h2", {}, "Règles communes"), gen));
}

/* ---------- équipe ---------- */
async function teamPage(el) {
  const u = (await api("GET", "/api/admin/users")).items;
  mount(el, h("div", { class: "bar" }, h("h1", {}, "Équipe"), h("button", { class: "primary", on: { click: () => userEditor() } }, icon("plus"), "Ajouter ou inviter")),
    h("div", { class: "card scroll" }, h("table", {}, cap("Équipe"), h("thead", {}, h("tr", {}, ths(["Nom", "Rôle", "2FA", "Connexion", "Dernière connexion", ""]))), h("tbody", {}, u.map((x) => h("tr", {}, h("td", {}, x.name, h("div", { class: "muted small" }, x.email), x.active ? null : h("span", { class: "badge cancelled" }, "désactivé"), x.invited ? h("span", { class: "badge pending" }, "invité, pas encore connecté") : null), h("td", {}, ROLE[x.role]), h("td", {}, x.totp_enabled ? h("span", { "aria-label": "activée" }, "✔") : h("span", { "aria-label": "non activée" }, "—")), h("td", {}, x.sso ? "SSO" : "Local"), h("td", {}, x.last_login ? fmtShortDay(x.last_login) : "—"), h("td", { class: "right" }, h("button", { class: "link", "aria-label": `Modifier le compte de ${x.name}`, on: { click: () => userEditor(x) } }, "Modifier")))))),
    h("p", { class: "muted small" }, "Propriétaire et administrateur : tout. Équipe : Activité (tableau de bord, agenda, rendez-vous, liste d'attente) et Mon compte, sans accès à la configuration.")));
}
function userEditor(u = null) {
  const n = !u; u = u || { name: "", email: "", role: "staff", active: true };
  const roles = ME.role === "owner" ? [["staff", "Équipe"], ["admin", "Administrateur"], ["owner", "Propriétaire"]] : [["staff", "Équipe"], ["admin", "Administrateur"]];
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, field("Nom", inp("name", u.name, { required: true })), field("E-mail", inp("email", u.email, { type: "email", required: true, disabled: !n })), field("Rôle", sel("role", roles, u.role)), n || !u.sso ? pwField(n ? "Mot de passe initial (facultatif)" : "Nouveau mot de passe (laisser vide pour conserver)", inp("password", "", { type: "password", autocomplete: "new-password" }), n ? "Laissez vide pour inviter : la personne se connecte avec SSO ou Google, avec cette adresse, et le rôle choisi ici s'applique. Sinon 12 caractères minimum." : "12 caractères minimum, lettres et chiffres.") : null, n ? null : chk("active", u.active, "Compte actif"));
  const acts = [{ label: "Enregistrer", class: "primary", run: async () => { const d = fd(f); try { const body = { name: d.name, role: d.role }; if (d.password) body.password = d.password; if (n) { body.email = d.email; await api("POST", "/api/admin/users", body); } else { body.active = !!d.active; await api("PATCH", "/api/admin/users/" + u.id, body); } toast("Enregistré."); shell(); } catch (e) { toast(e.message, true); return false; } } }];
  if (!n && u.totp_enabled) acts.push({ label: "Réinitialiser la 2FA", run: async () => { try { await api("PATCH", "/api/admin/users/" + u.id, { reset_totp: true }); toast("2FA désactivée."); shell(); } catch (e) { toast(e.message, true); return false; } } });
  if (!n && u.id !== ME.id) acts.push({ label: "Supprimer", class: "danger", run: async () => { if (!(await confirmBox(`Supprimer le compte de ${u.name} ?`, `${u.email} ne pourra plus se connecter. Cette action est définitive.`, "Supprimer le compte"))) return false; try { await api("DELETE", "/api/admin/users/" + u.id); shell(); } catch (e) { toast(e.message, true); return false; } } });
  modal(n ? "Nouveau compte ou invitation" : u.name, f, acts);
}
function showCodes(codes, after) {
  const d = modal("Codes de secours", h("div", {}, h("div", { class: "notice warn" }, icon("alert"), "Conservez-les maintenant dans un endroit sûr : ils ne seront plus jamais affichés."), h("pre", { class: "mono", style: "columns:2;font-size:1rem" }, codes.join("\n"))),
    [{ label: "Copier", run: async () => { await navigator.clipboard.writeText(codes.join("\n")).catch(() => {}); toast("Copiés."); return false; } }]);
  d.addEventListener("close", after);
}
async function accountPage(el) {
  const pw = h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => { const d = fd(pw); await api("POST", "/api/admin/me/password", { current: d.current, password: d.password }); toast("Mot de passe changé."); pw.reset(); }); } } }, field("Mot de passe actuel", inp("current", "", { type: "password", autocomplete: "current-password", required: true })), pwField("Nouveau mot de passe", inp("password", "", { type: "password", autocomplete: "new-password", required: true, minLength: 12 }), "12 caractères minimum, lettres et chiffres."), h("button", { class: "primary" }, "Changer"));
  const t = h("div", {});
  const drawT = () => {
    if (ME.totp_enabled) mount(t, h("p", {}, h("span", { class: "badge ok" }, icon("check"), "Double authentification active")),
      h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => { const r = await api("POST", "/api/admin/me/totp/recovery", { password: e.target.password.value }); showCodes(r.recovery_codes, drawT); }); } } }, h("h3", {}, "Codes de secours"), h("p", { class: "muted small" }, "8 codes à usage unique, utilisables à la place du code de l'application si vous perdez votre téléphone. Régénérer invalide les anciens."), field("Mot de passe pour confirmer", inp("password", "", { type: "password", required: true })), h("button", {}, icon("repeat"), "Générer de nouveaux codes")),
      h("h3", { class: "mt" }, "Désactiver"), h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => { await api("POST", "/api/admin/me/totp/disable", { password: e.target.password.value }); ME.totp_enabled = false; toast("2FA désactivée."); drawT(); }); } } }, field("Mot de passe pour confirmer", inp("password", "", { type: "password", required: true })), h("button", { class: "danger" }, "Désactiver")));
    else mount(t, h("p", { class: "muted" }, "Ajoutez une application d'authentification (Aegis, FreeOTP, Google Authenticator…)."), h("button", { on: { click: () => run(async () => {
      const r = await api("POST", "/api/admin/me/totp/start", {});
      mount(t, h("p", {}, "Scannez ce code avec votre application, ou saisissez la clé à la main."), h("div", { class: "qrbox" }, window.qrSvg(r.uri)), h("pre", { class: "mono" }, r.secret),
        h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => { const r = await api("POST", "/api/admin/me/totp/enable", { code: e.target.code.value }); ME.totp_enabled = true; toast("2FA activée."); showCodes(r.recovery_codes, drawT); }); } } }, field("Code à 6 chiffres", inp("code", "", { required: true, inputMode: "numeric", maxLength: 6 })), h("button", { class: "primary" }, "Activer")));
    }) } }, "Activer la double authentification"));
  };
  drawT();
  mount(el, h("h1", {}, "Mon compte"), h("div", { class: "card" }, h("dl", {}, h("dt", {}, "Nom"), h("dd", {}, ME.name), h("dt", {}, "E-mail"), h("dd", {}, ME.email), h("dt", {}, "Rôle"), h("dd", {}, ROLE[ME.role]))),
    ME.sso ? h("div", { class: "card muted" }, "Compte géré par votre fournisseur d'identité (SSO).") : [h("div", { class: "card" }, h("h2", {}, "Mot de passe"), pw), h("div", { class: "card" }, h("h2", {}, "Double authentification (TOTP)"), t)]);
}

/* ---------- intégrations ---------- */
async function integrationsPage(el) {
  const [tk, wh] = await Promise.all([api("GET", "/api/admin/tokens"), api("GET", "/api/admin/webhooks")]);
  const mcp = `${APPINFO.public_url}/mcp`;
  mount(el, h("h1", {}, "Intégrations"),
    h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, "Jetons d'API"), h("button", { class: "primary", on: { click: tokenEditor } }, "+ Créer un jeton")),
      h("p", { class: "muted small" }, "Un jeton donne accès à l'API REST (/api/admin/…) et au serveur MCP. Portées : lecture, écriture (rendez-vous), admin (configuration et journal). Un jeton peut être limité à certains services."),
      tk.items.length ? h("div", { class: "scroll" }, h("table", {}, cap("Jetons d'API"), h("thead", {}, h("tr", {}, ths(["Nom", "Portées", "Dernier usage", "Expire", ""]))), h("tbody", {}, tk.items.map((t) => h("tr", {}, h("td", {}, t.name, h("div", { class: "muted small mono" }, t.prefix + "…")), h("td", {}, t.scopes.join(", "), t.service_ids ? h("div", { class: "muted small" }, "limité à " + t.service_ids.length + " service(s)") : null), h("td", {}, t.last_used ? fmtShortDay(t.last_used) : "jamais"), h("td", {}, t.expires_at ? fmtShortDay(t.expires_at) : "—"),
        h("td", { class: "right" }, t.revoked ? h("span", { class: "badge cancelled" }, "révoqué") : h("button", { class: "link", "aria-label": "Révoquer le jeton " + t.name, on: { click: async () => { if (await confirmBox(`Révoquer le jeton « ${t.name} » ?`, `Les applications qui utilisent ce jeton (${t.prefix}…) perdent l'accès immédiatement. Cette action est définitive.`, "Révoquer")) run(async () => { await api("DELETE", "/api/admin/tokens/" + t.id); integrationsPage(el); }); } } }, "Révoquer"))))))) : h("p", { class: "muted" }, "Aucun jeton.")),
    h("div", { class: "card" }, h("h2", {}, "Serveur MCP"), APPINFO.mcp ? [h("p", {}, "Point d'accès : ", h("code", {}, mcp)), h("p", { class: "muted small" }, "Créez un jeton, puis déclarez le serveur dans votre assistant. Exemple :"), h("pre", {}, JSON.stringify({ mcpServers: { rdv: { url: mcp, headers: { Authorization: "Bearer <jeton>" } } } }, null, 2)),
      h("p", { class: "muted small" }, "Outils : services, créneaux, rendez-vous (lire, créer, déplacer, annuler, statut), statistiques, blocage de période. Aucun e-mail n'est envoyé aux clients tant que l'assistant n'a pas demandé notify=true.")] : h("p", { class: "muted" }, "Désactivé sur cette instance. Activez-le dans la carte « Réglages des intégrations » ci-dessous (section « Serveur MCP »).")),
    h("div", { class: "card" }, h("div", { class: "bar" }, h("h2", {}, "Webhooks"), wh.enabled ? h("button", { on: { click: webhookEditor } }, "+ Ajouter") : null),
      wh.enabled ? (wh.items.length ? h("table", {}, h("tbody", {}, wh.items.map((w) => h("tr", {}, h("td", {}, w.url, h("div", { class: "muted small" }, w.events, w.failures ? ` · ${w.failures} échec(s)` : "")), h("td", { class: "right" }, h("button", { class: "link", "aria-label": "Tester le webhook " + w.url, on: { click: () => run(async () => { await api("POST", `/api/admin/webhooks/${w.id}/test`, {}); toast("Événement de test en file."); }) } }, "Tester"), " ", h("button", { class: "link", "aria-label": "Supprimer le webhook " + w.url, on: { click: () => run(async () => { await api("DELETE", "/api/admin/webhooks/" + w.id); integrationsPage(el); }) } }, "Supprimer")))))) : h("p", { class: "muted" }, "Aucun webhook."))
        : h("p", { class: "muted" }, "Désactivés sur cette instance. Activez-les dans la carte « Réglages des intégrations » ci-dessous (section « Webhooks sortants »). Les cibles privées (réseau local) sont refusées tant que « Autoriser les adresses privées » n'est pas coché dans cette carte.")),
    h("section", { class: "card", id: "integ-card", "aria-labelledby": "integ-h" }));
  integCard($("#integ-card", el));
}
/* Carte « Réglages des intégrations » (webhooks sortants, MCP, SIEM) : lit et écrit GET/PUT /api/admin/integrations.
   Contrat tolérant : chaque clé objet de la réponse est une section, chaque valeur simple un champ ; les secrets sont masqués par le serveur,
   un champ secret laissé vide reste inchangé ; 404 = fonction absente de ce serveur. */
const INTEG_SECTIONS = { webhooks: "Webhooks sortants", mcp: "Serveur MCP", siem: "Envoi SIEM" };
const INTEG_LABELS = { enabled: "Activé", url: "Adresse (URL)", secret: "Secret", token: "Jeton", events: "Événements (séparés par des virgules)", format: "Format", host: "Hôte", port: "Port", timeout_ms: "Délai (ms)", allow_private: "Autoriser les adresses privées", retries: "Nouvelles tentatives", path: "Chemin" };
const isSecretKey = (k) => /secret|token|password|passwd|api_?key|jeton/i.test(k) && !/_set$|configured$/i.test(k);
async function integCard(el) {
  const head = () => h("h2", { id: "integ-h" }, "Réglages des intégrations");
  let r;
  try { r = await api("GET", "/api/admin/integrations"); }
  catch (e) { if (e.status === 404) return mount(el, head(), h("p", { class: "muted" }, "Non disponible sur cette version du serveur.")); if (e.status === 401) throw e; return mount(el, head(), notice(e.message)); }
  const data = r && typeof r.integrations === "object" && r.integrations && !Array.isArray(r.integrations) ? r.integrations : r || {};
  const secs = Object.entries(data).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v));
  if (!secs.length) return mount(el, head(), h("p", { class: "muted" }, "Aucun réglage d'intégration n'est exposé par ce serveur."));
  const ctl = []; // { sec, key, kind, node }
  const body = secs.map(([sk, o]) => {
    const ents = Object.entries(o); for (const [k] of ents.slice()) { const m = /^(.+)_set$/.exec(k); if (m && !(m[1] in o)) ents.push([m[1], ""]); }
    const rows = ents.filter(([k]) => !/^(effective|source)$|_effective$|_source$|unreadable$/i.test(k)).filter(([k, v]) => v === null || ["string", "number", "boolean"].includes(typeof v) || Array.isArray(v)).filter(([k]) => !/_set$|^has_|configured$|masked$/i.test(k)).map(([k, v]) => {
      const label = INTEG_LABELS[k] || k.replace(/_/g, " "), name = sk + "." + k;
      let node, kind;
      if (typeof v === "boolean") { node = chk(name, v, label); kind = "bool"; }
      else if (isSecretKey(k)) { const set = !!v || o[k + "_set"] === true || o["has_" + k] === true; node = field(label, inp(name, "", { type: "password", autocomplete: "new-password", placeholder: set ? "Défini : laisser vide pour ne pas le modifier" : "" }), set ? "Valeur actuelle masquée. Un champ vide ne change rien." : "Non défini."); kind = "secret"; }
      else if (Array.isArray(v)) { node = field(label, inp(name, v.join(", "))); kind = "list"; }
      else if (typeof v === "number") { node = field(label, inp(name, v, { type: "number" })); kind = "num"; }
      else { node = field(label, inp(name, v ?? "", { type: /url$/i.test(k) ? "url" : "text" })); kind = "text"; }
      ctl.push({ sec: sk, key: k, kind, name });
      return node;
    });
    return h("fieldset", { class: "integ-set" }, h("legend", {}, INTEG_SECTIONS[sk] || sk), rows.length ? rows : h("p", { class: "muted small" }, "Aucun réglage modifiable."));
  });
  const f = h("form", { on: { submit: (e) => { e.preventDefault(); run(async () => {
    const d = fd(f), out = {};
    for (const c of ctl) {
      const raw = d[c.name]; (out[c.sec] = out[c.sec] || {});
      if (c.kind === "bool") out[c.sec][c.key] = raw !== undefined;
      else if (c.kind === "secret") { if (raw) out[c.sec][c.key] = raw; }
      else if (c.kind === "list") out[c.sec][c.key] = String(raw || "").split(",").map((x) => x.trim()).filter(Boolean);
      else if (c.kind === "num") { if (raw !== "" && raw !== undefined) out[c.sec][c.key] = +raw; }
      else out[c.sec][c.key] = raw ?? "";
    }
    await api("PUT", "/api/admin/integrations", out); toast("Intégrations enregistrées."); integCard(el);
  }); } } }, body, h("button", { class: "primary" }, "Enregistrer les intégrations"));
  mount(el, head(), h("p", { class: "muted small" }, "Les secrets ne sont jamais affichés : laissez un champ secret vide pour conserver la valeur actuelle."), f);
}
function tokenEditor() {
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, field("Nom (usage)", inp("name", "", { required: true, placeholder: "Assistant IA, site web…" })),
    h("div", { role: "group", "aria-labelledby": "tok-scopes" }, lbl("Portées", "tok-scopes"), chk("read", true, "read — lire rendez-vous et configuration"), chk("write", false, "write — créer, déplacer, annuler"), isAdmin() ? chk("admin", false, "admin — configuration et journal d'audit") : null),
    field("Limiter à des services", h("select", { name: "svc", multiple: true, size: Math.min(6, SERVICES.length || 1) }, SERVICES.map((s) => h("option", { value: s.id }, s.name))), "Aucun sélectionné = tous. Un jeton limité ne peut pas porter la portée admin."), field("Expiration (jours, vide = jamais)", inp("days", "", { type: "number", min: 1 })));
  modal("Nouveau jeton", f, [{ label: "Créer", class: "primary", run: async (dlg) => { const d = fd(f); const scopes = ["read", "write", "admin"].filter((s) => d[s]); try {
    const r = await api("POST", "/api/admin/tokens", { name: d.name, scopes, service_ids: [...f.svc.selectedOptions].map((o) => +o.value), expires_days: d.days ? +d.days : undefined });
    const box = modal("Jeton créé", h("div", {}, notice("Copiez-le maintenant : il ne sera plus jamais affiché.", "ok"), h("pre", { class: "mono" }, r.token)), [{ label: "Copier", run: async () => { await navigator.clipboard.writeText(r.token).catch(() => {}); toast("Copié."); return false; } }]);
    box.addEventListener("close", () => shell());
  } catch (e) { toast(e.message, true); return false; } } }]);
}
function webhookEditor() {
  const f = h("form", { on: { submit: (e) => e.preventDefault() } }, field("URL (https)", inp("url", "", { type: "url", required: true })), h("p", { class: "muted small" }, "Tous les événements : booking.created, booking.cancelled, booking.moved, booking.status, booking.paid, waitlist.joined, waitlist.offered, waitlist.expired, waitlist.converted."));
  modal("Nouveau webhook", f, [{ label: "Créer", class: "primary", run: async () => { try { const r = await api("POST", "/api/admin/webhooks", { url: f.url.value }); modal("Secret de signature", h("div", {}, notice("Affiché une seule fois.", "ok"), h("pre", { class: "mono" }, r.secret), h("p", { class: "small muted" }, r.note))).addEventListener("close", () => shell()); } catch (e) { toast(e.message, true); return false; } } }]);
}

/* ---------- journal d'audit ---------- */
let AF = { action: "", actor: "" };
async function auditPage(el) {
  const f = h("form", { class: "row end", on: { submit: (e) => { e.preventDefault(); AF = fd(f); auditPage(el); } } }, field("Action (préfixe)", inp("action", AF.action, { placeholder: "booking., auth., token." })), field("Acteur", inp("actor", AF.actor)), h("button", { class: "primary" }, "Filtrer"));
  const q = new URLSearchParams({ ...(AF.action && { action: AF.action }), ...(AF.actor && { actor: AF.actor }) });
  const r = await api("GET", "/api/admin/audit?limit=200&" + q);
  mount(el, h("div", { class: "bar" }, h("h1", {}, "Journal d'audit"), h("div", { class: "row fit" }, h("a", { class: "btn", href: "/api/admin/audit/export?format=csv&" + q }, "CSV"), h("a", { class: "btn", href: "/api/admin/audit/export?format=json&" + q }, "JSON"))),
    h("p", { class: "muted small" }, "Chaque connexion, modification et appel d'API est tracé. Conservation : voir Système › Fonctionnement › État de l'instance. Les actions faites par jeton ou par assistant IA sont signalées."), h("div", { class: "card" }, f),
    h("div", { class: "card scroll" }, h("table", {}, cap("Journal d'audit"), h("thead", {}, h("tr", {}, ths(["Date", "Acteur", "Action", "Cible", "Détail"]))), h("tbody", {}, r.items.map((e) => h("tr", {}, h("td", { class: "small" }, fmtShortDay(e.ts) + " " + fmt(e.ts, { hour: "2-digit", minute: "2-digit", second: "2-digit" })), h("td", {}, e.actor_label || e.actor_type, e.via_token ? h("span", { class: "badge", title: "via jeton d'API" }, "jeton") : null, e.ip ? h("div", { class: "muted small" }, e.ip) : null), h("td", { class: "mono" }, e.action), h("td", { class: "small" }, e.target_type ? `${e.target_type} #${e.target_id}` : ""), h("td", { class: "small mono" }, Object.keys(e.detail).length ? JSON.stringify(e.detail) : "")))))));
}
/* ---------- À propos et mise à jour ---------- */
const UPD_STATES = { requested: "Demande déposée", running: "Mise à jour en cours", done: "Mise à jour terminée", failed: "Échec : ancienne version rétablie", idle: "" };
async function updateBanner(content) {
  let u; try { u = await api("GET", "/api/admin/update"); } catch { return; }
  if (!u.available || localStorage.getItem("rdv-upd-dismiss") === u.latest) return;
  const b = h("div", { class: "notice ok", role: "status" }, icon("info"), h("span", {}, `La version ${u.latest} est disponible (vous utilisez la ${u.current}). `), h("a", { href: "#about" }, "Voir les détails"), " ",
    h("button", { class: "link", on: { click: () => { localStorage.setItem("rdv-upd-dismiss", u.latest); b.remove(); } } }, "Masquer"));
  content.prepend(b);
}
async function aboutPage(el) {
  const u = await api("GET", "/api/admin/update");
  const row = (k, v) => h("tr", {}, h("th", { style: "width:14em;text-align:left" }, k), h("td", {}, v));
  const when = (ms) => ms ? fmtShortDay(ms) + " " + fmtTime(ms) : "—";
  const reload = () => aboutPage(el);
  // dernière sauvegarde : affichée seulement si l'API la fournit (horodatage en ms, en s ou ISO)
  const bk = u.last_backup !== undefined ? u.last_backup : u.last_backup_at !== undefined ? u.last_backup_at : u.backup && typeof u.backup === "object" ? (u.backup.last !== undefined ? u.backup.last : u.backup.last_at) : undefined;
  const bkv = bk && typeof bk === "object" ? bk.at : bk;
  const bkMs = typeof bkv === "number" ? (bkv < 1e11 ? bkv * 1000 : bkv) : typeof bkv === "string" ? Date.parse(bkv) : NaN;
  const backupRow = bk === undefined ? [] : [row("Dernière sauvegarde", Number.isFinite(bkMs) && bkMs > 0 ? when(bkMs) : "Aucune sauvegarde")];
  const noRelease = !!u.error && !u.latest && /Aucune release/.test(u.error);
  const state = !u.enabled ? h("span", { class: "badge" }, "Vérification désactivée")
    : noRelease ? h("span", { class: "badge" }, "Aucune release publiée")
    : u.error && !u.latest ? h("span", { class: "badge cancelled" }, "Vérification impossible")
    : u.available ? h("span", { class: "badge pending" }, "Mise à jour disponible") : u.up_to_date ? h("span", { class: "badge done" }, "À jour") : h("span", { class: "badge" }, "Pas encore vérifié");
  const st = u.updater;
  // L'état écrit par le service de l'hôte (status.json) n'est jamais remis à « idle » après une mise à jour :
  // sans ce filtrage par âge, « Mise à jour terminée » (ou un échec) resterait affiché indéfiniment.
  const UPD_BUSY_STALE_MS = 30 * 60 * 1000;   // au-delà, « en cours »/« demande déposée » est considéré planté (même seuil que l'hôte)
  const UPD_DONE_VISIBLE_MS = 24 * 3600 * 1000; // durée d'affichage d'un résultat terminé/échoué avant qu'il s'efface tout seul
  const UPD_NOTICE_KEY = "rdv-upd-notice-dismiss";
  const age = st && st.updated_at ? Date.now() - st.updated_at : Infinity;
  const stStuck = st && ["requested", "running"].includes(st.state) && age > UPD_BUSY_STALE_MS;
  const busy = st && ["requested", "running"].includes(st.state) && !stStuck;
  let updNotice = null;
  if (st && st.state && st.state !== "idle") {
    const label = [UPD_STATES[st.state] || st.state, st.version ? ` (${st.version})` : "", st.message ? " — " + st.message : ""].join("");
    if (stStuck) {
      updNotice = notice("La mise à jour semble bloquée (dernier signal il y a plus de 30 min) : vérifiez le service rdvisio-updater sur l'hôte.", "warn");
    } else if (busy) {
      updNotice = notice(label, "ok");
    } else if (age < UPD_DONE_VISIBLE_MS && String(st.updated_at) !== localStorage.getItem(UPD_NOTICE_KEY)) {
      updNotice = h("div", { class: "notice " + (st.state === "failed" ? "err" : "ok"), role: st.state === "failed" ? "alert" : "status", style: "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap" },
        h("span", {}, label),
        h("button", { class: "link", on: { click: () => { localStorage.setItem(UPD_NOTICE_KEY, String(st.updated_at)); reload(); } } }, "Masquer"));
    }
  }
  const confirmUpdate = () => modal("Mettre à jour vers la " + u.latest,
    h("div", {}, h("p", {}, `Une sauvegarde de la base est effectuée, puis l'application passe de la ${u.current} à la ${u.latest}. Le service redémarre : il sera indisponible quelques instants et vous serez peut-être déconnecté.`),
      h("p", { class: "muted small" }, "Si la nouvelle version ne démarre pas correctement, l'ancienne est rétablie automatiquement.")),
    [{ label: "Sauvegarder et mettre à jour", class: "primary", run: async () => { try { await api("POST", "/api/admin/update/apply", {}); toast("Demande envoyée."); reload(); } catch (e) { toast(e.message, true); return false; } } }]);
  mount(el, pageHead("À propos", "Version en marche et mises à jour."),
    h("div", { class: "card" }, h("table", { class: "kv" }, h("tbody", {},
      row("Version en marche", u.current), row("Schéma de base", `${u.schema} (attendu : ${u.schema_expected})`), row("Démarrage", when(u.started_at)),
      row("Dernière version connue", u.latest || "—"), row("État", state), row("Dernière vérification", when(u.checked_at)), row("Dépôt", u.repo), ...backupRow))),
    u.error && !noRelease ? notice("Dernière vérification : " + u.error, "warn") : null,
    h("div", { class: "card" }, h("h2", {}, "Mises à jour"),
      h("p", { class: "muted small" }, "Lorsque la vérification est activée, l'application interroge l'API publique de GitHub (releases/latest) au plus une fois toutes les 12 h. Rien sur votre instance n'est envoyé. Désactivée par défaut."),
      h("div", { class: "row fit", style: "align-items:center;gap:12px" }, h("span", {}, "Vérification des nouvelles versions : ", h("strong", {}, u.enabled ? "activée" : "désactivée")),
        h("button", { on: { click: () => run(async () => { await api("PUT", "/api/admin/settings", { update_check: !u.enabled }); SETTINGS.update_check = !u.enabled; reload(); }) } }, u.enabled ? "Désactiver" : "Activer la vérification"),
        u.enabled ? h("button", { on: { click: () => run(async () => {
          const r = await api("POST", "/api/admin/update/check", {});
          toast(r.error && !r.latest ? "Vérification impossible : " + r.error : r.available ? `Nouvelle version disponible : ${r.latest}.` : "Vous utilisez déjà la dernière version.", !!(r.error && !r.latest));
          reload();
        }) } }, "Vérifier maintenant") : null,
        u.can_update && ME.role === "owner" ? h("button", { class: "primary", on: { click: confirmUpdate } }, "Mettre à jour vers la " + u.latest) : null),
      u.available && u.updater_mounted && ME.role !== "owner" ? h("p", { class: "muted small" }, "Seul le propriétaire peut lancer la mise à jour.") : null,
      u.available && !u.updater_mounted ? h("p", { class: "muted small" }, "Mise à jour par bouton non configurée sur cette installation : voir la procédure dans la documentation.") : null,
      updNotice),
    u.latest && u.notes ? h("div", { class: "card" }, h("h2", {}, "Notes de la version " + u.latest), h("pre", { style: "white-space:pre-wrap;word-break:break-word;font-family:inherit" }, u.notes), u.url ? h("p", { class: "small" }, h("a", { href: u.url, target: "_blank", rel: "noopener noreferrer" }, "Voir sur GitHub")) : null) : null);
  if (busy) { // suivi de l'avancement ; le serveur redémarre en cours de route, on réessaie jusqu'au retour
    const poll = () => setTimeout(() => { if (location.hash.slice(1).split("?")[0] !== "about") return; aboutPage(el).catch(poll); }, 3000);
    poll();
  }
}
/* Tableaux : en-têtes de colonnes (scope) et étiquettes de cellules pour l'affichage en cartes sur petit écran (CSS « table.stack »). */
{
  const decorate = () => {
    for (const tb of document.querySelectorAll("table:not([data-dec])")) {
      tb.dataset.dec = "1"; if (tb.classList.contains("kv")) continue;
      tb.classList.add("stack");
      const heads = [...tb.querySelectorAll("thead th")]; heads.forEach((th) => th.setAttribute("scope", "col"));
      if (!heads.length) continue;
      const labels = heads.map((th) => (th.dataset.label !== undefined ? th.dataset.label : th.textContent.trim()));
      for (const tr of tb.querySelectorAll("tbody tr")) [...tr.children].forEach((td, i) => { if (td.tagName === "TD") td.dataset.label = labels[i] || ""; });
    }
  };
  new MutationObserver(decorate).observe(document.body, { childList: true, subtree: true });
}
I18N.init().then(boot);
