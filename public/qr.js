// Générateur de QR code (octets, correction M, versions 1 à 10), sans dépendance.
// Sert à afficher le QR d'enrôlement TOTP : le secret ne quitte pas le navigateur.
(function () {
  "use strict";
  const DATA = [0, 16, 28, 44, 64, 86, 108, 124, 154, 182, 216];
  const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const BLOCKS = [0, [[1, 16]], [[1, 28]], [[1, 44]], [[2, 32]], [[2, 43]], [[4, 27]], [[4, 31]], [[2, 38], [2, 39]], [[3, 36], [2, 37]], [[4, 43], [1, 44]]];
  const ALIGN = [0, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  const EXP = new Array(512), LOG = new Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function rsRemainder(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) {
      const next = new Array(gen.length + 1).fill(0);
      gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
      gen = next;
    }
    const rem = new Array(n).fill(0);
    for (const b of data) {
      const f = b ^ rem.shift(); rem.push(0);
      for (let i = 0; i < n; i++) rem[i] ^= mul(gen[i + 1], f);
    }
    return rem;
  }

  function bch(value, poly, bits, topBit) {
    let v = value << bits;
    for (let i = topBit; i >= bits; i--) if ((v >> i) & 1) v ^= poly << (i - bits);
    return (value << bits) | v;
  }

  function encode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let ver = 0;
    for (let v = 2; v <= 10; v++) { if (bytes.length <= DATA[v] - (v < 10 ? 2 : 3)) { ver = v; break; } }
    if (!ver) throw new Error("Texte trop long pour le QR code.");
    const bits = [];
    const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach((b) => put(b, 8));
    const cap = DATA[ver] * 8;
    put(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
    // blocs + correction d'erreurs, entrelacés
    const blocks = []; let pos = 0;
    BLOCKS[ver].forEach(([count, len]) => { for (let i = 0; i < count; i++) { const d = words.slice(pos, pos + len); pos += len; blocks.push({ d, e: rsRemainder(d, EC[ver]) }); } });
    const out = [];
    const maxLen = Math.max(...blocks.map((b) => b.d.length));
    for (let i = 0; i < maxLen; i++) blocks.forEach((b) => { if (i < b.d.length) out.push(b.d[i]); });
    for (let i = 0; i < EC[ver]; i++) blocks.forEach((b) => out.push(b.e[i]));
    return { ver, stream: out.flatMap((w) => Array.from({ length: 8 }, (_, i) => (w >> (7 - i)) & 1)) };
  }

  function build(text) {
    const { ver, stream } = encode(text);
    const n = 17 + 4 * ver;
    const mk = () => Array.from({ length: n }, () => new Array(n).fill(false));
    const fn = mk();
    const base = mk();
    const set = (m, r, c, v) => { if (r >= 0 && c >= 0 && r < n && c < n) { m[r][c] = v; fn[r][c] = true; } };
    const finder = (r, c) => { for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) { const on = i >= 0 && i <= 6 && j >= 0 && j <= 6 && (i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4)); set(base, r + i, c + j, on); } };
    finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) { set(base, 6, i, i % 2 === 0); set(base, i, 6, i % 2 === 0); }
    const ap = ALIGN[ver];
    ap.forEach((r) => ap.forEach((c) => {
      if ((r === 6 && c === 6) || (r === 6 && c === ap[ap.length - 1]) || (c === 6 && r === ap[ap.length - 1])) return;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) set(base, r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
    }));
    set(base, n - 8, 8, true);
    for (let i = 0; i < 9; i++) { set(base, 8, i, false); set(base, i, 8, false); }
    for (let i = 0; i < 8; i++) { set(base, 8, n - 1 - i, false); set(base, n - 1 - i, 8, false); }
    if (ver >= 7) {
      const info = bch(ver, 0x1f25, 12, 17);
      for (let i = 0; i < 18; i++) { const b = ((info >> i) & 1) === 1; const a = Math.floor(i / 3), c = (i % 3) + n - 11; set(base, a, c, b); set(base, c, a, b); }
    }
    // placement des données (zigzag)
    const data = mk(); let k = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) {
        const c = right - j; const up = ((right + 1) & 2) === 0; const r = up ? n - 1 - v : v;
        if (!fn[r][c] && k < stream.length) data[r][c] = stream[k++] === 1;
      }
    }
    const masks = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];
    const render = (mi) => {
      const g = base.map((row) => row.slice());
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!fn[r][c]) g[r][c] = data[r][c] !== masks[mi](r, c);
      const f = bch((0 << 3) | mi, 0x537, 10, 14) ^ 0x5412; // niveau M = 00
      const bit = (i) => ((f >> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) g[i][8] = bit(i);
      g[7][8] = bit(6); g[8][8] = bit(7); g[8][7] = bit(8);
      for (let i = 9; i < 15; i++) g[8][14 - i] = bit(i);
      for (let i = 0; i < 8; i++) g[8][n - 1 - i] = bit(i);
      for (let i = 8; i < 15; i++) g[n - 15 + i][8] = bit(i);
      g[n - 8][8] = true;
      return g;
    };
    const penalty = (g) => {
      let p = 0;
      const line = (get) => { for (let a = 0; a < n; a++) { let run = 1; for (let b = 1; b < n; b++) { if (get(a, b) === get(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } } };
      line((a, b) => g[a][b]); line((a, b) => g[b][a]);
      for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (g[r][c] === g[r][c + 1] && g[r][c] === g[r + 1][c] && g[r][c] === g[r + 1][c + 1]) p += 3;
      const pat = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], rev = pat.slice().reverse();
      const hit = (get, a, b, q) => q.every((v, i) => (get(a, b + i) ? 1 : 0) === v);
      for (let a = 0; a < n; a++) for (let b = 0; b <= n - 11; b++) for (const q of [pat, rev]) { if (hit((x, y) => g[x][y], a, b, q)) p += 40; if (hit((x, y) => g[y][x], a, b, q)) p += 40; }
      const dark = g.flat().filter(Boolean).length;
      return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
    };
    let best = null, bestP = Infinity;
    for (let m = 0; m < 8; m++) { const g = render(m); const p = penalty(g); if (p < bestP) { bestP = p; best = g; } }
    return best;
  }

  function qrPath(text) {
    const g = build(text), n = g.length; let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (g[r][c]) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { size: n + 8, d };
  }
  function qrSvg(text) {
    const { size, d } = qrPath(text), NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "QR code");
    svg.setAttribute("shape-rendering", "crispEdges"); svg.setAttribute("class", "qr");
    const bg = document.createElementNS(NS, "rect"); bg.setAttribute("width", size); bg.setAttribute("height", size); bg.setAttribute("fill", "#fff");
    const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); p.setAttribute("fill", "#000");
    svg.append(bg, p);
    return svg;
  }
  if (typeof window !== "undefined") window.qrSvg = qrSvg;
  if (typeof module !== "undefined") module.exports = { qrPath, build };
})();
