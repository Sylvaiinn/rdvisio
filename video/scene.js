/* Rdvisio — vidéo publicitaire. Horloge déterministe : window.__seek(tMs) dessine l'image à l'instant t.
   Aucune dépendance, aucune ressource externe (police Inter locale). Paramètres d'URL : ?lang=fr|en&ar=16x9|9x16 */
(() => {
'use strict';
const Q = new URLSearchParams(location.search);
const LANG = Q.get('lang') === 'en' ? 'en' : 'fr';
const P = Q.get('ar') === '9x16';                 // portrait
const W = P ? 1080 : 1920, H = P ? 1920 : 1080;
const DUR = 36;
const cv = document.getElementById('c');
cv.width = W; cv.height = H; cv.style.width = W + 'px'; cv.style.height = H + 'px';
document.documentElement.lang = LANG;
const ctx = cv.getContext('2d');

/* ---------- textes ---------- */
const TXT = {
  fr: {
    title: P ? [['Prenez'], ['rendez-vous'], ['Sans'], ['friction']] : [['Prenez', 'rendez-vous'], ['Sans', 'friction']],
    dotAfter: P ? [1, 3] : [0, 1],   // indices de ligne qui finissent par un point
    kw: ['Services', 'Créneaux', 'Intervenants', 'Liste d’attente', 'Rappels', 'Paiement'],
    svcName: 'Séance de conseil', dur: '45 min', price: '60 €', book: 'Réserver',
    month: 'Décembre 2026', wd: ['L', 'M', 'M', 'J', 'V', 'S', 'D'],
    people: ['Camille', 'Noé', 'Inès'],
    full: 'Complet', free: 'Libre', notif: 'Une place s’est libérée',
    r1: 'J-1', r2: 'H-2',
    link: 'pay.example/r/42', pay: 'Payer', pending: 'En attente', paid: 'Payé',
    data: P ? ['Vos données', 'restent', 'chez vous'] : ['Vos données', 'restent chez vous'],
    cmd: 'docker compose up -d', started: 'rdv-app  Started',
    stack: ['Open source', 'Auto-hébergé', 'Zéro dépendance'],
    agpl: 'AGPL-3.0', url: 'sylvaiinn.github.io/rdvisio'
  },
  en: {
    title: P ? [['Book'], ['appointments'], ['Without'], ['friction']] : [['Book', 'appointments'], ['Without', 'friction']],
    dotAfter: P ? [1, 3] : [0, 1],
    kw: ['Services', 'Time slots', 'Staff', 'Waitlist', 'Reminders', 'Payment'],
    svcName: 'Consulting session', dur: '45 min', price: '€60', book: 'Book',
    month: 'December 2026', wd: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
    people: ['Camille', 'Noé', 'Inès'],
    full: 'Full', free: 'Open', notif: 'A slot just opened',
    r1: '1 day before', r2: '2 h before',
    link: 'pay.example/r/42', pay: 'Pay', pending: 'Pending', paid: 'Paid',
    data: P ? ['Your data', 'stays', 'with you'] : ['Your data', 'stays with you'],
    cmd: 'docker compose up -d', started: 'rdv-app  Started',
    stack: ['Open source', 'Self-hosted', 'Zero dependencies'],
    agpl: 'AGPL-3.0', url: 'sylvaiinn.github.io/rdvisio'
  }
}[LANG];

/* ---------- palette (brand/palette.json) ---------- */
const DARK = { bg: '#161615', fg: '#ecebe8', mut: '#9b9992', line: '#3a3935', surf: '#1c1c1b', acc: '#2f6b4f', ink: '#8fc4a4', on: '#ffffff', weak: '#212f27', ok: '#58c58a', warn: '#e0b04a', dark: true };
const LIGHT = { bg: '#ffffff', fg: '#1f1f1d', mut: '#6b6b66', line: '#dcdcd8', surf: '#f9f9f8', acc: '#2f6b4f', ink: '#275841', on: '#ffffff', weak: '#ecf2ef', ok: '#17693f', warn: '#8a5a00', dark: false };
const LIGHT2 = Object.assign({}, LIGHT, { bg: '#f9f9f8', surf: '#ffffff' });
const SAGE300 = '#8fc4a4', SAGE700 = '#2f6b4f', SAGE100 = '#e4ece6';

/* ---------- easing & utilitaires ---------- */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const E = {
  lin: x => x,
  outExpo: x => x >= 1 ? 1 : 1 - Math.pow(2, -10 * x),
  inExpo: x => x <= 0 ? 0 : Math.pow(2, 10 * x - 10),
  outCubic: x => 1 - Math.pow(1 - x, 3),
  inOutCubic: x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2,
  inCubic: x => x * x * x,
  outBack: x => { const c1 = 1.2, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }
};
const seg = (t, a, b, f = E.inOutCubic) => f(clamp((t - a) / (b - a)));

const SAFE_T = P ? 160 : 0, SAFE_B = P ? 280 : 0;
const CY = (SAFE_T + H - SAFE_B) / 2;      // centre vertical de la zone utile
const CX = W / 2;

function rr(x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fillRR(x, y, w, h, r, fill, stroke, lw = 2) {
  rr(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function setFont(size, w = 600, ls = -0.02) {
  ctx.font = `${w} ${size}px Inter`;
  ctx.letterSpacing = (ls * size).toFixed(2) + 'px';
}
function measure(s, size, w = 600, ls = -0.02) { setFont(size, w, ls); return ctx.measureText(s).width; }
function fitSize(s, maxW, maxS, w = 600, ls = -0.02) { return Math.min(maxS, maxW / measure(s, 100, w, ls) * 100); }
function txt(s, x, y, size, color, o = {}) {
  const { w = 600, align = 'left', a = 1, ls = -0.02 } = o;
  if (a <= 0) return;
  setFont(size, w, ls);
  ctx.globalAlpha = a; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y); ctx.globalAlpha = 1; ctx.textAlign = 'left';
}
/* texte qui monte depuis un masque (progression p 0..1) */
function maskTxt(s, x, y, size, color, p, o = {}) {
  if (p <= 0.001) return;
  const { w = 600, ls = -0.02, align = 'left' } = o;
  const wd = measure(s, size, w, ls);
  const x0 = align === 'center' ? x - wd / 2 : align === 'right' ? x - wd : x;
  ctx.save(); ctx.beginPath(); ctx.rect(x0 - size * .2, y - size * .95, wd + size * .4, size * 1.35); ctx.clip();
  txt(s, x0, y + (1 - p) * size * 1.05, size, color, { w, ls });
  ctx.restore();
}
function circle(x, y, r, fill, stroke, lw = 2) {
  if (r <= 0) return; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function polyPartial(pts, p, color, lw) {
  const L = []; let tot = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); L.push(d); tot += d; }
  let rem = tot * clamp(p); if (rem <= 0) return;
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    if (rem >= L[i - 1]) { ctx.lineTo(pts[i][0], pts[i][1]); rem -= L[i - 1]; }
    else { const f = rem / L[i - 1]; ctx.lineTo(lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f)); break; }
  }
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}
function check(cx, cy, r, p, color, lw) {
  polyPartial([[cx - r * .45, cy + r * .02], [cx - r * .1, cy + r * .38], [cx + r * .5, cy - r * .32]], p, color, lw);
}
/* tracé SVG dessiné progressivement (longueur calculée via un <path> SVG) */
const svgNS = 'http://www.w3.org/2000/svg';
function pathLen(d) { const p = document.createElementNS(svgNS, 'path'); p.setAttribute('d', d); return p.getTotalLength(); }
function strokePath(path2d, len, p, color, lw) {
  if (p <= 0.002) return;
  ctx.save(); ctx.setLineDash([len * clamp(p), len + 50]); ctx.lineDashOffset = 0;
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(path2d); ctx.restore();
}
function fillBg(c) { ctx.fillStyle = c; ctx.fillRect(0, 0, W, H); }

/* ---------- monogramme (brand/monogram-dark.svg) ---------- */
const R_D = 'M16 36V12h10.5a6.6 6.6 0 0 1 0 13.2H16M26.5 25.2L33.5 36';
const R_PATH = new Path2D(R_D);
let R_LEN = 60;
/* dessine le monogramme centré en (cx,cy), taille size ; sq = 0 (point) → 1 (carré arrondi) ; draw = progression du R */
function monogram(cx, cy, size, sq, draw, dot, fill = SAGE300, ink = '#161615') {
  const half = lerp(dot, size / 2, sq);
  const rad = lerp(half, size * 11 / 48, sq);
  rr(cx - half, cy - half, half * 2, half * 2, rad); ctx.fillStyle = fill; ctx.fill();
  if (draw > 0.002) {
    ctx.save(); ctx.translate(cx - size / 2, cy - size / 2); ctx.scale(size / 48, size / 48);
    strokePath(R_PATH, R_LEN, draw, ink, 4.4); ctx.restore();
  }
}

/* ======================================================================
   SCÈNE 0 (0–3 s) : point sauge qui pulse puis se déforme en monogramme
   ====================================================================== */
const M0 = P ? 300 : 260;
function sceneIntro(t) {
  fillBg(DARK.bg);
  const cx = CX, cy = CY - (P ? 40 : 0);
  const appear = seg(t, 0.1, 0.5, E.outExpo);
  const dotR = M0 * 0.08;
  // deux battements
  const beat = (t0) => { const u = clamp((t - t0) / 0.6); return u > 0 && u < 1 ? Math.sin(u * Math.PI) : 0; };
  const b = Math.max(beat(0.35), beat(0.95));
  // anneaux d'onde
  for (const t0 of [0.35, 0.95]) {
    const u = clamp((t - t0) / 0.9);
    if (u > 0 && u < 1) circle(cx, cy, dotR * (1 + u * 4.5) , null, `rgba(143,196,164,${(1 - u) * 0.55})`, 3);
  }
  const morph = seg(t, 1.35, 2.0, E.inOutCubic);
  if (morph <= 0) {
    circle(cx, cy, dotR * appear * (1 + 0.28 * b), SAGE300);
  } else {
    const sizeNow = lerp(dotR * 2, M0, E.outExpo(clamp((t - 1.35) / 0.65)));
    monogram(cx, cy, sizeNow, E.inOutCubic(clamp((t - 1.35) / 0.65)), seg(t, 1.85, 2.45, E.inOutCubic), dotR);
  }
}
/* ======================================================================
   SCÈNE 1 (3–8 s) : titre cinétique mot par mot
   ====================================================================== */
function titleLayout() {
  const lines = TXT.title;
  const maxW = W * (P ? 0.84 : 0.84);
  let size = P ? 190 : 170;
  const lw = l => measure(l.join(' '), size) + size * 0.2;
  let wmax = Math.max(...lines.map(lw));
  if (wmax > maxW) { size = size * maxW / wmax; wmax = Math.max(...lines.map(lw)); }
  const lh = size * 1.12;
  const x0 = (W - wmax) / 2;
  const y0 = CY - (lines.length - 1) * lh / 2 + size * 0.32;
  const words = [];
  lines.forEach((l, li) => {
    let x = x0;
    l.forEach((w, wi) => {
      const wd = measure(w, size);
      words.push({ s: w, x, y: y0 + li * lh, wd, li, last: wi === l.length - 1 });
      x += wd + measure(' ', size, 600, -0.02) ;
    });
  });
  return { size, lh, words, x0, wmax };
}
let TL, DOTR, FINAL_DOT;
function dotPos(li) { const w = TL.words.filter(o => o.li === li && o.last)[0]; return { x: w.x + w.wd + TL.size * 0.035 + DOTR, y: w.y - DOTR }; }
const TSTART = P ? [3.55, 4.0, 5.05, 5.55] : [3.55, 4.05, 5.2, 5.7];
function sceneTitle(t) {
  fillBg(DARK.bg);
  const size = TL.size;
  const exit = seg(t, 4.35, 4.85, E.inCubic);      // sortie (t local = t - 3) ; voir plus bas
  let idx = 0;
  TL.words.forEach((o, i) => {
    const st = TSTART[i] - 3;
    const p = seg(t, st, st + 0.8, E.outExpo) * (1 - seg(t, 4.3 + i * 0.07, 4.75 + i * 0.07, E.inCubic));
    maskTxt(o.s, o.x, o.y, size, DARK.fg, p);
    if (o.last) {
      const li = o.li;
      if (li === TXT.dotAfter[0]) {
        const d = dotPos(li), pp = seg(t, st + 0.35, st + 0.8, E.outBack) * (1 - seg(t, 4.3, 4.8, E.inCubic));
        circle(d.x, d.y, DOTR * pp, SAGE300);
      }
    }
  });
  // point voyageur : sort du monogramme et va se poser en fin de dernière ligne
  const cx0 = CX, cy0 = CY - (P ? 40 : 0);
  const fly = seg(t, 0.55, 1.5, E.inOutCubic);
  const shrink = seg(t, 0.0, 0.55, E.inOutCubic);
  const landed = fly >= 1;
  const x = lerp(cx0, FINAL_DOT.x, fly), y = lerp(cy0, FINAL_DOT.y, fly) - 140 * Math.sin(Math.PI * fly);
  const exitDot = 1 - seg(t, 4.5, 4.95, E.inCubic);
  if (t < 0.55) {
    monogram(cx0, cy0, lerp(M0, M0 * 0.16, shrink), 1 - seg(t, 0.12, 0.55, E.inOutCubic), 1 - seg(t, 0, 0.25, E.inOutCubic), M0 * 0.08);
  }
  if (t >= 0.55) {
    const pulse = landed ? 1 + 0.22 * Math.sin(clamp((t - 1.5) / 3.2) * Math.PI * 4) * (1 - clamp((t - 1.5) / 3.2)) : 1;
    circle(x, y, lerp(M0 * 0.08, DOTR, fly) * pulse * exitDot, SAGE300);
    // onde à l'atterrissage et à l'arrivée du dernier mot
    for (const t0 of [1.5, 2.9]) {
      const u = clamp((t - t0) / 0.8);
      if (u > 0 && u < 1) circle(x, y, DOTR * (1 + u * 3.2), null, `rgba(143,196,164,${(1 - u) * 0.5})`, 3);
    }
  }
}

/* ======================================================================
   SCÈNES 2–7 : vignettes (mot-clé géant → micro-UI)
   ====================================================================== */
const VSTART = 8, VD = 16 / 6;
const THEMES = [DARK, LIGHT, DARK, LIGHT2, DARK, LIGHT];
const UX = P ? CX : W * 0.705, UY = P ? 1090 : CY, US = P ? 1.5 : 1.62;
function keyword(i, t, th) {
  const s = TXT.kw[i];
  const gs = fitSize(s, W * 0.86, P ? 210 : 300);
  const fs = P ? fitSize(s, W * 0.84, 112) : fitSize(s, W * 0.40, 96);
  const gwd = measure(s, gs), fwd = measure(s, fs);
  const gx = (W - gwd) / 2, gy = CY + gs * 0.34;
  const fx = P ? (W - fwd) / 2 : W * 0.075, fy = P ? 420 : CY + fs * 0.34;
  const m = seg(t, 0.7, 1.3, E.inOutCubic);
  const size = lerp(gs, fs, m), x = lerp(gx, fx, m), y = lerp(gy, fy, m);
  setFont(size);
  for (let k = 0; k < s.length; k++) {
    const pre = ctx.measureText(s.slice(0, k)).width;
    const cp = seg(t, 0.05 + 0.04 * k, 0.05 + 0.04 * k + 0.6, E.outExpo);
    if (cp <= 0.001) continue;
    ctx.save(); ctx.beginPath(); ctx.rect(x + pre - size * .1, y - size * .98, size * 1.1, size * 1.4); ctx.clip();
    txt(s[k], x + pre, y + (1 - cp) * size * 1.05, size, th.fg); ctx.restore(); setFont(size);
  }
  // filet d'accent
  const bw = 96 * m * (P ? 1 : 1);
  const bx = P ? CX - bw / 2 : fx;
  fillRR(bx, fy + fs * 0.32 + 14, bw, 9, 4.5, th.dark ? SAGE300 : SAGE700);
}
function pop(t, a, d = 0.5, f = E.outExpo) { return seg(t, a, a + d, f); }
function card(w, h, th, p = 1, r = 34) { // carte centrée en (0,0), animée du point à la carte
  const ww = lerp(46, w, p), hh = lerp(46, h, clamp(p * 1.15));
  fillRR(-ww / 2, -hh / 2, ww, hh, lerp(23, r, p), th.surf, th.line, 2);
  return { ww, hh };
}
function clipCard(w, h, r = 34) { rr(-w / 2, -h / 2, w, h, r); ctx.clip(); }
function sc(p, cx, cy) { ctx.translate(cx, cy); ctx.scale(p, p); ctx.translate(-cx, -cy); }

const UI = [];
/* 0 Services : la carte se compose, durée et prix */
UI[0] = (t, th) => {
  const cp = pop(t, 1.0, 0.7);
  card(600, 400, th, cp);
  ctx.save(); clipCard(600, 400);
  // titre
  circle(-260, -118, 9 * pop(t, 1.45, 0.4, E.outBack), th.dark ? SAGE300 : SAGE700);
  maskTxt(TXT.svcName, -236, -104, 40, th.fg, pop(t, 1.45, 0.6));
  // pastilles durée / prix
  const pw1 = 190, pw2 = 150;
  let p1 = pop(t, 1.65, 0.5, E.outBack);
  ctx.save(); sc(p1, -260 + pw1 / 2, -20); fillRR(-260, -52, pw1, 64, 32, null, th.line, 2);
  circle(-232, -20, 13, null, th.mut, 3); polyPartial([[-232, -29], [-232, -20], [-225, -16]], 1, th.mut, 3);
  txt(TXT.dur, -204, -9, 30, th.fg, { w: 500 }); ctx.restore();
  let p2 = pop(t, 1.8, 0.5, E.outBack);
  ctx.save(); sc(p2, -60 + pw2 / 2, -20); fillRR(-60, -52, pw2, 64, 32, th.weak, th.dark ? '#2f6b4f' : th.line, 2);
  txt(TXT.price, -60 + pw2 / 2, -9, 30, th.ink, { w: 600, align: 'center' }); ctx.restore();
  // filet + bouton
  const ln = pop(t, 1.9, 0.5);
  fillRR(-260, 62, 520 * ln, 2, 1, th.line);
  const bp = pop(t, 2.0, 0.5, E.outBack);
  const press = 1 - 0.07 * Math.sin(Math.PI * clamp((t - 2.3) / 0.28));
  ctx.save(); sc(bp * press, 140, 130);
  fillRR(20, 98, 240, 64, 20, th.acc); txt(TXT.book, 140, 140, 30, th.on, { align: 'center' }); ctx.restore();
  // marge d'ondulation du clic
  const u = clamp((t - 2.3) / 0.5); if (u > 0 && u < 1) { rr(20 - u * 18, 98 - u * 18, 240 + u * 36, 64 + u * 36, 20 + u * 12); ctx.strokeStyle = `rgba(143,196,164,${(1 - u) * .7})`; ctx.lineWidth = 3; ctx.stroke(); }
  ctx.restore();
};
/* 1 Créneaux : grille qui se remplit, sélection, coche */
UI[1] = (t, th) => {
  card(600, 520, th, pop(t, 0.9, 0.6));
  const cp = pop(t, 0.9, 0.6); if (cp < 0.6) return;
  ctx.save(); clipCard(600, 520);
  maskTxt(TXT.month, -240, -190, 28, th.mut, pop(t, 1.1, 0.5), { w: 500 });
  const cell = 52, gap = 12, x0 = -(7 * cell + 6 * gap) / 2;
  TXT.wd.forEach((d, c) => txt(d, x0 + c * (cell + gap) + cell / 2, -138, 20, th.mut, { w: 500, align: 'center', a: pop(t, 1.15, 0.4) }));
  for (let r = 0; r < 3; r++) for (let c = 0; c < 7; c++) {
    const day = 7 + r * 7 + c, off = c >= 5, sel = day === 22;
    const p = pop(t, 1.15 + (r * 7 + c) * 0.016, 0.45, E.outBack);
    const cx = x0 + c * (cell + gap) + cell / 2, cy = -88 + r * 64;
    const hl = sel ? pop(t, 1.6, 0.3, E.outBack) : 0;
    ctx.save(); sc(p * (1 + 0.1 * hl * (sel ? 1 : 0)), cx, cy);
    if (off) { fillRR(cx - cell / 2, cy - cell / 2, cell, cell, 15, null, th.line, 2); txt(String(day), cx, cy + 7, 20, th.mut, { w: 500, align: 'center', a: .85 }); }
    else if (sel) { fillRR(cx - cell / 2, cy - cell / 2, cell, cell, 15, hl > 0.5 ? th.acc : th.weak); txt(String(day), cx, cy + 7, 22, hl > 0.5 ? th.on : th.fg, { w: 600, align: 'center' }); }
    else { fillRR(cx - cell / 2, cy - cell / 2, cell, cell, 15, th.weak); txt(String(day), cx, cy + 7, 22, th.fg, { w: 500, align: 'center' }); }
    ctx.restore();
  }
  // créneaux horaires → confirmation
  const times = ['09:00', '10:30', '14:00'];
  const cw = 150, chg = 22, tx0 = -(3 * cw + 2 * chg) / 2;
  const conf = seg(t, 2.1, 2.35, E.inOutCubic);
  times.forEach((s, k) => {
    const p = pop(t, 1.75 + k * 0.1, 0.45, E.outBack);
    const x = tx0 + k * (cw + chg), y = 138;
    const selected = k === 1, sel = selected ? pop(t, 1.98, 0.25, E.outExpo) : 0;
    if (!selected) { ctx.save(); sc(p, x + cw / 2, y); ctx.globalAlpha = 1 - conf; fillRR(x, y - 26, cw, 52, 26, null, th.line, 2); txt(s, x + cw / 2, y + 8, 24, th.fg, { w: 500, align: 'center' }); ctx.restore(); }
    else {
      const ww = lerp(cw, 60, conf), hh = 52 + (60 - 52) * conf, xx = lerp(x + cw / 2, 0, conf) - ww / 2;
      ctx.save(); sc(p, x + cw / 2, y); fillRR(xx, y - hh / 2, ww, hh, hh / 2, sel > 0.5 ? th.acc : null, sel > 0.5 ? th.acc : th.line, 2);
      txt(s, x + cw / 2, y + 8, 24, th.on, { w: 600, align: 'center', a: (1 - conf * 2 > 0 ? 1 - conf * 2 : 0) * (sel > 0.5 ? 1 : 0) });
      txt(s, x + cw / 2, y + 8, 24, th.fg, { w: 500, align: 'center', a: (1 - conf * 2 > 0 ? 1 - conf * 2 : 0) * (sel > 0.5 ? 0 : 1) });
      ctx.restore();
      check(0, y, 30, seg(t, 2.25, 2.62, E.outCubic), '#ffffff', 5);
    }
  });
  ctx.restore();
};
/* 2 Intervenants : trois pastilles, une choisie */
UI[2] = (t, th) => {
  const names = TXT.people, pw = 520, ph = 92, gap = 118;
  const sel = pop(t, 2.05, 0.35, E.outExpo);
  names.forEach((n, k) => {
    const p = pop(t, 1.0 + k * 0.12, 0.6);
    const y = (k - 1) * gap, isSel = k === 1;
    ctx.save(); ctx.globalAlpha = clamp(p * 1.5); ctx.translate((1 - p) * 90, y);
    const s2 = isSel ? 1 + 0.03 * Math.sin(Math.PI * sel) : 1;
    sc(s2, 0, 0);
    fillRR(-pw / 2, -ph / 2, pw, ph, ph / 2, isSel ? lerpColor(th.surf, th.acc, sel) : th.surf, isSel && sel > 0.2 ? th.acc : th.line, 2);
    const fgc = isSel && sel > 0.5 ? th.on : th.fg;
    circle(-pw / 2 + 46, 0, 30, isSel && sel > 0.5 ? 'rgba(255,255,255,.2)' : th.weak);
    txt(n[0], -pw / 2 + 46, 10, 28, isSel && sel > 0.5 ? th.on : th.ink, { w: 600, align: 'center' });
    txt(n, -pw / 2 + 96, 11, 32, fgc, { w: 500 });
    // radio
    const rx = pw / 2 - 48;
    circle(rx, 0, 17, null, isSel && sel > 0.5 ? 'rgba(255,255,255,.9)' : th.mut, 3);
    if (isSel) { check(rx, 0, 30, seg(t, 2.25, 2.6, E.outCubic), '#ffffff', 5); }
    ctx.restore();
  });
  // curseur
  const cu = seg(t, 1.5, 2.0, E.inOutCubic);
  const cxp = lerp(250, 150, cu), cyp = lerp(210, 8, cu);
  const cA = pop(t, 1.45, 0.2) * (1 - seg(t, 2.45, 2.65, E.lin));
  if (cA > 0) {
    ctx.save(); ctx.globalAlpha = cA; ctx.translate(cxp, cyp);
    const press = 1 - 0.18 * Math.sin(Math.PI * clamp((t - 2.0) / 0.22)); ctx.scale(press, press);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 34); ctx.lineTo(9, 26); ctx.lineTo(16, 40); ctx.lineTo(22, 37); ctx.lineTo(15, 23); ctx.lineTo(26, 22); ctx.closePath();
    ctx.fillStyle = th.fg; ctx.fill(); ctx.strokeStyle = th.bg; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
  }
  const u = clamp((t - 2.0) / 0.5); if (u > 0 && u < 1) circle(150, 8, 14 + u * 60, null, `rgba(143,196,164,${(1 - u) * .8})`, 3);
};
function lerpColor(a, b, t) {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(lerp(v, pb[i], t))).join(',')})`;
}
/* 3 Liste d'attente : créneau complet, la file avance, notification */
UI[3] = (t, th) => {
  card(600, 520, th, pop(t, 0.9, 0.6));
  if (pop(t, 0.9, 0.6) < 0.6) return;
  ctx.save(); clipCard(600, 520);
  // créneau
  const sp = pop(t, 1.1, 0.5, E.outBack);
  const open = seg(t, 2.0, 2.3, E.outExpo);
  ctx.save(); sc(sp, -130, -170);
  fillRR(-250, -204, 240, 68, 34, open > 0.5 ? th.acc : th.weak, open > 0.5 ? th.acc : th.line, 2);
  txt('14:00', -130, -161, 32, open > 0.5 ? th.on : th.mut, { w: 600, align: 'center' });
  if (open < 0.5) fillRR(-215, -171, 170 * (1 - open * 2), 3, 1.5, th.mut);
  ctx.restore();
  txt(open > 0.5 ? TXT.free : TXT.full, 30, -160, 32, open > 0.5 ? th.ink : th.mut, { w: 600, a: pop(t, 1.3, 0.4) });
  // file d'attente
  const rows = [0, 1, 2];
  rows.forEach(k => {
    const p = pop(t, 1.2 + k * 0.12, 0.55);
    const adv = seg(t, 1.75, 2.25, E.inOutCubic);
    let y = -50 + k * 78 - adv * 78;
    let a = p, scl = 1;
    if (k === 0) { y = lerp(-50, -170, adv); scl = lerp(1, 0.6, adv); a = p * (1 - seg(t, 2.05, 2.3, E.lin)); }
    ctx.save(); ctx.globalAlpha = clamp(a); ctx.translate((1 - p) * 60, 0); sc(scl, 0, y);
    fillRR(-250, y - 28, 500, 56, 28, th.weak, null);
    circle(-218, y, 17, th.dark ? '#2f6b4f' : SAGE300);
    fillRR(-184, y - 6, 170 - k * 24, 12, 6, th.mut);
    txt(String(k + 1), 222, y + 8, 22, th.mut, { w: 600, align: 'right' });
    ctx.restore();
  });
  // notification
  const np = pop(t, 2.15, 0.5, E.outBack);
  if (np > 0) {
    ctx.save(); ctx.translate(0, lerp(120, 0, np)); ctx.globalAlpha = clamp(np * 1.4);
    fillRR(-250, 168, 500, 68, 34, th.acc);
    // petite cloche
    ctx.save(); ctx.translate(-212, 202); ctx.scale(.42, .42); ctx.lineWidth = 6; ctx.strokeStyle = th.on; ctx.lineCap = 'round'; ctx.stroke(BELL_B); ctx.stroke(BELL_C); ctx.restore();
    txt(TXT.notif, -178, 211, 28, th.on, { w: 600 });
    ctx.restore();
  }
  ctx.restore();
};
const BELL_BODY = 'M-46 34H46C34 24 30 8 30 -16C30 -40 14 -54 0 -54C-14 -54 -30 -40 -30 -16C-30 8 -34 24 -46 34Z';
const BELL_CLAP = 'M-14 50C-10 62 10 62 14 50';
const BELL_B = new Path2D(BELL_BODY), BELL_C = new Path2D(BELL_CLAP);
let BELL_LEN = 300, CLAP_LEN = 40;
/* 4 Rappels : cloche tracée, courriel qui part */
UI[4] = (t, th) => {
  const bx = P ? -130 : -120, by = -40;
  const swing = 0.22 * Math.sin((t - 1.45) * 16) * Math.exp(-(t - 1.45) * 2.2) * (t > 1.45 ? 1 : 0);
  ctx.save(); ctx.translate(bx, by - 54 * 2.7 * 0.0); ctx.translate(0, -90); ctx.rotate(swing); ctx.translate(0, 90);
  ctx.scale(2.7, 2.7);
  strokePath(BELL_B, BELL_LEN, seg(t, 0.95, 1.55, E.inOutCubic), th.fg, 4.4);
  strokePath(BELL_C, CLAP_LEN, seg(t, 1.45, 1.7, E.outCubic), th.fg, 4.4);
  ctx.restore();
  // point d'alerte sauge
  circle(bx + 78, by - 92, 14 * pop(t, 1.5, 0.35, E.outBack), th.dark ? SAGE300 : SAGE700);
  // enveloppe
  const ep = pop(t, 1.45, 0.45, E.outBack), fl = seg(t, 2.15, 2.66, E.inOutCubic);
  const ex = 230 + fl * 200, ey = -30 - fl * 50;
  ctx.save(); ctx.globalAlpha = clamp(ep * 1.5) * (1 - seg(t, 2.5, 2.66, E.lin)); ctx.translate(ex, ey); ctx.scale(ep * (1 - 0.35 * fl), ep * (1 - 0.35 * fl));
  fillRR(-86, -58, 172, 116, 22, th.surf, th.dark ? SAGE300 : SAGE700, 5);
  polyPartial([[-70, -36], [0, 14], [70, -36]], seg(t, 1.6, 1.95), th.dark ? SAGE300 : SAGE700, 5);
  ctx.restore();
  // traînée
  for (let k = 0; k < 3; k++) { const u = seg(t, 2.1 + k * 0.05, 2.5 + k * 0.05, E.outCubic); if (u > 0 && u < 1) circle(230 + 20 * k + u * 90 - 40, -30 - u * 25, 6 - k, th.dark ? SAGE300 : SAGE700); }
  // chips J-1 / H-2
  [[TXT.r1, -1], [TXT.r2, 1]].forEach(([s, k], idx) => {
    const p = pop(t, 1.55 + idx * 0.15, 0.5, E.outBack);
    const w = measure(s, 28, 500) + 52, x = idx === 0 ? -w - 12 : 12;
    ctx.save(); sc(p, x + w / 2, 205); fillRR(x, 172, w, 62, 31, th.weak, th.dark ? th.line : th.line, 2);
    txt(s, x + w / 2, 213, 28, th.ink, { w: 600, align: 'center' }); ctx.restore();
  });
};
/* 5 Paiement : lien, pastille payé */
UI[5] = (t, th) => {
  card(600, 420, th, pop(t, 0.9, 0.6));
  if (pop(t, 0.9, 0.6) < 0.6) return;
  ctx.save(); clipCard(600, 420);
  // champ lien
  const lp = pop(t, 1.2, 0.55);
  ctx.save(); ctx.globalAlpha = clamp(lp * 1.5); ctx.translate(0, (1 - lp) * 40);
  fillRR(-260, -150, 520, 84, 26, th.bg, th.line, 2);
  // icône lien (deux maillons)
  ctx.save(); ctx.translate(-222, -108); ctx.rotate(-Math.PI / 4); fillRR(-20, -9, 24, 18, 9, null, th.mut, 3.5); fillRR(-4, -9, 24, 18, 9, null, th.mut, 3.5); ctx.restore();
  txt(TXT.link, -180, -97, 28, th.fg, { w: 500 });
  const bpress = 1 - 0.08 * Math.sin(Math.PI * clamp((t - 1.85) / 0.25));
  ctx.save(); sc(bpress, 200, -108); fillRR(120, -138, 124, 60, 18, th.acc); txt(TXT.pay, 182, -98, 26, th.on, { w: 600, align: 'center' }); ctx.restore();
  ctx.restore();
  // pastille d'état : en attente → payé
  const sp = pop(t, 1.5, 0.5, E.outBack), m = seg(t, 2.1, 2.45, E.inOutCubic);
  const w1 = measure(TXT.pending, 32, 600) + 96, w2 = measure(TXT.paid, 32, 600) + 96;
  const ww = lerp(w1, w2, m), y = 90;
  ctx.save(); sc(sp, 0, y);
  fillRR(-ww / 2, y - 44, ww, 88, 44, lerpColor(th.weak, th.dark ? '#1f3a2b' : '#e1efe7', m), m > 0.5 ? (th.dark ? th.ok : th.ok) : th.warn, 3);
  // texte en glissement
  ctx.save(); rr(-ww / 2 + 56, y - 40, ww - 70, 80, 0); ctx.clip();
  const colw = m > 0.5 ? th.ok : th.warn;
  txt(TXT.pending, -ww / 2 + 56 + 0, y + 11 - m * 60, 32, th.warn, { w: 600, a: 1 - m });
  txt(TXT.paid, -ww / 2 + 56, y + 11 + (1 - m) * 60, 32, th.ok, { w: 600, a: m });
  ctx.restore();
  // pastille ronde → coche
  const dx = -ww / 2 + 36;
  if (m < 0.5) circle(dx, y, 8, th.warn);
  else { circle(dx, y, 8 + 4 * (m - .5) * 2, null, th.ok, 3.5); }
  if (m >= 0.5) check(dx, y, 26 * 0.7, seg(t, 2.35, 2.62, E.outCubic), th.ok, 4.5);
  ctx.restore();
  ctx.restore();
};
function sceneVignette(i, t) {
  const th = THEMES[i];
  fillBg(th.bg);
  keyword(i, t, th);
  ctx.save(); ctx.translate(UX, UY); ctx.scale(US, US); UI[i](t, th); ctx.restore();
}

/* ======================================================================
   SCÈNE 8 (24–30 s) : données chez vous + terminal + trois mots
   ====================================================================== */
function sceneData(t) {
  const th = DARK; fillBg(th.bg);
  const lines = TXT.data;
  const size = (() => { let s = P ? 170 : 150; const mw = Math.max(...lines.map(l => measure(l, s))); const lim = W * 0.84; return mw > lim ? s * lim / mw : s; })();
  const lh = size * 1.12;
  const wmax = Math.max(...lines.map(l => measure(l, size)));
  const x0 = (W - wmax) / 2;
  const tw = P ? 900 : wmax, thh = P ? 140 : 132;
  const blockH = lines.length * lh + 70 + thh + 100;
  const yTop = CY - blockH / 2 + size * 0.84;
  const exit = seg(t, 3.05, 3.55, E.inOutCubic);       // sortie du titre et du terminal
  let wi = 0;
  lines.forEach((l, li) => {
    let x = x0;
    l.split(' ').forEach((w) => {
      const st = 0.25 + wi * 0.28; wi++;
      const p = seg(t, st, st + 0.8, E.outExpo) * (1 - seg(t, 3.0 + wi * 0.05, 3.5 + wi * 0.05, E.inCubic));
      maskTxt(w, x, yTop + li * lh, size, th.fg, p);
      x += measure(w + ' ', size);
    });
  });
  // point sauge de fin de phrase
  const lastW = lines[lines.length - 1].split(' ').slice(-1)[0];
  const lx = x0 + (lines[lines.length - 1].includes(' ') ? measure(lines[lines.length - 1].split(' ').slice(0, -1).join(' ') + ' ', size) : 0) + measure(lastW, size);
  const dp = seg(t, 0.25 + (wi - 1) * 0.28 + 0.35, 0.25 + (wi - 1) * 0.28 + 0.8, E.outBack) * (1 - seg(t, 3.0, 3.5, E.inCubic));
  circle(lx + size * 0.035 + size * 0.085, yTop + (lines.length - 1) * lh - size * 0.085, size * 0.085 * dp, SAGE300);
  // terminal
  const ty = yTop + (lines.length - 1) * lh + 70;
  const tp = seg(t, 1.0, 1.55, E.outExpo) * (1 - exit);
  if (tp > 0.01) {
    ctx.save(); ctx.globalAlpha = clamp(tp * 1.6);
    const tx = x0;
    const cxm = tx + tw / 2, ww = lerp(60, tw, tp);
    // si la sortie est en cours : le terminal se réduit
    fillRR(cxm - ww / 2, ty, ww, thh, 28, th.surf, th.line, 2);
    ctx.save(); rr(cxm - ww / 2, ty, ww, thh, 28); ctx.clip();
    const fs = P ? 44 : 50;
    const typed = Math.floor(clamp((t - 1.5) / 1.3) * TXT.cmd.length);
    const shown = TXT.cmd.slice(0, typed);
    txt('$', tx + 44, ty + thh / 2 + fs * .34, fs, SAGE300, { w: 600 });
    txt(shown, tx + 44 + fs * 1.1, ty + thh / 2 + fs * .34, fs, th.fg, { w: 500, ls: 0 });
    const caretOn = typed < TXT.cmd.length || (Math.floor((t - 2.8) * 2) % 2 === 0) || t < 2.8;
    if (tp > 0.9 && caretOn && t < 3.4) fillRR(tx + 44 + fs * 1.1 + measure(shown, fs, 500, 0) + 5, ty + thh / 2 - fs * .6, 5, fs * 1.2, 2.5, SAGE300);
    ctx.restore(); ctx.restore();
    // ligne de retour
    const sp = seg(t, 2.95, 3.25, E.outExpo) * (1 - exit);
    if (sp > 0.01) {
      const y2 = ty + thh + 70;
      check(tx + 50, y2 - 13, 40, seg(t, 2.95, 3.25, E.outCubic), th.ok, 6);
      maskTxt(TXT.started, tx + 96, y2, 38, th.mut, sp, { w: 500, ls: 0 });
    }
  }
  // trois mots qui s'empilent
  const st = TXT.stack, ssz = P ? 112 : 128;
  const sw = st.map(s => measure(s, ssz));
  const sx0 = (W - Math.max(...sw)) / 2 + 0;
  const sy0 = CY - (st.length - 1) * ssz * 1.3 / 2 + ssz * 0.32;
  st.forEach((s, k) => {
    const a = 3.65 + k * 0.5;
    const p = seg(t, a, a + 0.75, E.outExpo);
    maskTxt(s, sx0 + 0, sy0 + k * ssz * 1.3, ssz, th.fg, p);
    const dp2 = seg(t, a + 0.1, a + 0.45, E.outBack);
    circle(sx0 - ssz * 0.42, sy0 + k * ssz * 1.3 - ssz * 0.3, ssz * 0.09 * dp2, SAGE300);
  });
}

/* ======================================================================
   SCÈNE 9 (30–36 s) : retour au monogramme, logotype, AGPL, adresse
   ====================================================================== */
function sceneOutro(t) {
  const th = DARK; fillBg(th.bg);
  const ms = P ? 280 : 230;
  const wsz = P ? 160 : 190;
  const ww = measure('Rdvisio', wsz);
  const gap = P ? 0 : 56;
  let mx, my, wx, wy;
  if (P) { mx = CX; my = CY - 230; wx = (W - ww) / 2; wy = CY + 30 + wsz * 0.34; }
  else { const tot = ms + gap + ww; const x0 = (W - tot) / 2; mx = x0 + ms / 2; my = CY - 60; wx = x0 + ms + gap; wy = my + wsz * 0.34; }
  const sq = seg(t, 0.05, 0.7, E.outExpo);
  const size = lerp(ms * 0.16, ms, sq);
  monogram(mx, my, size, E.inOutCubic(clamp((t - 0.05) / 0.65)), seg(t, 0.55, 1.15, E.inOutCubic), ms * 0.08);
  for (let k = 0; k < 7; k++) {
    const s = 'Rdvisio'; setFont(wsz); const pre = ctx.measureText(s.slice(0, k)).width;
    const cp = seg(t, 0.9 + k * 0.05, 0.9 + k * 0.05 + 0.7, E.outExpo);
    if (cp <= 0.001) continue;
    ctx.save(); ctx.beginPath(); ctx.rect(wx + pre - wsz * .1, wy - wsz * .98, wsz * 1.1, wsz * 1.4); ctx.clip();
    txt(s[k], wx + pre, wy + (1 - cp) * wsz * 1.05, wsz, th.fg); ctx.restore();
  }
  const ay = P ? wy + 150 : my + ms / 2 + 140;
  const asz = P ? 54 : 50;
  const ap = seg(t, 2.0, 2.7, E.outExpo);
  const aw = measure(TXT.agpl, asz, 600, 0.04);
  maskTxt(TXT.agpl, CX, ay, asz, SAGE300, ap, { w: 600, ls: 0.04, align: 'center' });
  fillRR(CX - 60 * ap, ay + 34, 120 * ap, 5, 2.5, SAGE700);
  const usz = P ? fitSize(TXT.url, W * 0.84, 64, 500, -0.01) : 62;
  const up = seg(t, 2.8, 3.5, E.outExpo);
  maskTxt(TXT.url, CX, ay + (P ? 120 : 110), usz, th.fg, up, { w: 500, ls: -0.01, align: 'center' });
}

/* ======================================================================
   Chronologie, transitions par masque, __seek
   ====================================================================== */
const SCENES = [
  { s: 0, f: sceneIntro },
  { s: 3, f: sceneTitle },
  ...[0, 1, 2, 3, 4, 5].map(i => ({ s: VSTART + i * VD, f: t => sceneVignette(i, t) })),
  { s: 24, f: sceneData },
  { s: 30, f: sceneOutro }
];
// centre et forme du masque d'ouverture pour chaque scène (à partir de la 3e)
const TR = 0.75;
const MASKS = {
  2: () => ({ k: 'circle', x: FINAL_DOT.x, y: FINAL_DOT.y }),
  3: () => ({ k: 'circle', x: W, y: H }),
  4: () => ({ k: 'rect', dir: 'x' }),
  5: () => ({ k: 'circle', x: CX, y: 0 }),
  6: () => ({ k: 'circle', x: 0, y: CY }),
  7: () => ({ k: 'rect', dir: 'y' }),
  8: () => ({ k: 'circle', x: CX, y: H }),
  9: () => ({ k: 'circle', x: CX, y: CY })
};
function maskPath(m, u) {
  const dmax = Math.hypot(W, H);
  if (m.k === 'circle') { const r = u * Math.hypot(Math.max(m.x, W - m.x), Math.max(m.y, H - m.y)) * 1.02; ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); return r; }
  // rectangle arrondi qui s'élargit depuis le centre
  if (m.dir === 'x') { const w = u * W * 1.05, h = lerp(H * 0.2, H * 1.05, u); rr(CX - w / 2, CY - h / 2, w, h, lerp(h / 2, 0, u)); return w; }
  const h = u * H * 1.05, w = lerp(W * 0.2, W * 1.05, u); rr(CX - w / 2, CY - h / 2, w, h, lerp(w / 2, 0, u)); return h;
}
window.__duration = DUR * 1000;
window.__seek = function (tMs) {
  const t = clamp(tMs / 1000, 0, DUR);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
  let i = SCENES.length - 1; while (i > 0 && t < SCENES[i].s) i--;
  const sc0 = SCENES[i], tl = t - sc0.s;
  if (i >= 2 && tl < TR) {
    const prev = SCENES[i - 1];
    ctx.save(); prev.f(t - prev.s); ctx.restore();
    const u = E.inOutCubic(clamp(tl / TR));
    ctx.save(); const m = MASKS[i](); maskPath(m, u); ctx.clip(); sc0.f(tl); ctx.restore();
    // liseré sauge au bord du masque
    if (m.k === 'circle') { const r = Math.max(0, u * Math.hypot(Math.max(m.x, W - m.x), Math.max(m.y, H - m.y)) * 1.02); ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.strokeStyle = `rgba(47,107,79,${(1 - u) * 0.9})`; ctx.lineWidth = 6; ctx.stroke(); }
  } else sc0.f(tl);
  // fondu d'entrée (0,25 s) et de sortie (0,6 s) vers l'encre
  const fade = Math.max(1 - clamp(t / 0.25), clamp((t - (DUR - 0.6)) / 0.6));
  if (fade > 0) { ctx.globalAlpha = fade; fillBg('#161615'); ctx.globalAlpha = 1; }
};
window.__ready = (async () => {
  await document.fonts.load('600 100px Inter'); await document.fonts.load('500 100px Inter');
  await document.fonts.ready;
  TL = titleLayout(); DOTR = TL.size * 0.085; FINAL_DOT = dotPos(TXT.dotAfter[1]);
  R_LEN = pathLen(R_D); BELL_LEN = pathLen(BELL_BODY); CLAP_LEN = pathLen(BELL_CLAP);
  window.__seek(0);
  return true;
})();
})();
