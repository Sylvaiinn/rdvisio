#!/usr/bin/env node
// Rendu image par image de la vidéo Rdvisio via Chromium (CDP) puis encodage ffmpeg.
// Zéro dépendance : Node >= 22 (WebSocket et fetch natifs), Chromium/Chrome et ffmpeg installés.
//
//   node video/render.mjs --stills 0.5,2.5,9.5 --lang fr --ar 16x9 --outdir /tmp/stills
//   node video/render.mjs --lang fr --ar 16x9 --silent out.mp4        (vidéo seule)
//   node video/render.mjs --all [--out /root/videos/rdvisio]           (4 vidéos + audio + affiche + GIF)
//
// Variables : CHROME (chemin du navigateur), FFMPEG / FFPROBE (dossier ou binaire), FRAMES_DIR (défaut /tmp/rdv-video-frames).
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, rmSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const FPS = 30, DUR = 36;
const FRAMES = process.env.FRAMES_DIR || '/tmp/rdv-video-frames';
const FF = process.env.FFMPEG ? (existsSync(process.env.FFMPEG) && statSync(process.env.FFMPEG).isDirectory() ? join(process.env.FFMPEG, 'ffmpeg') : process.env.FFMPEG) : 'ffmpeg';
const FP = process.env.FFPROBE || (FF.endsWith('ffmpeg') ? FF.replace(/ffmpeg$/, 'ffprobe') : 'ffprobe');

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const home = process.env.HOME || '/root';
  const c = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    ...['1254', '1248', '1208'].map(v => `${home}/.hermes/tools/chromium-${v}/chrome-linux64/chrome`)];
  return c.find(existsSync) || 'chromium';
}

/* ---------- petit serveur statique (les polices ne se chargent pas depuis file://) ---------- */
function serve() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  const srv = createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]); const f = join(HERE, p === '/' ? 'index.html' : p);
    if (!f.startsWith(HERE) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': mime[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f));
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv)));
}

/* ---------- client CDP minimal ---------- */
async function launch(w, h) {
  const udd = join(tmpdir(), 'rdv-video-chrome-' + process.pid); mkdirSync(udd, { recursive: true });
  const proc = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--force-device-scale-factor=1', '--remote-debugging-port=0', `--user-data-dir=${udd}`, `--window-size=${w},${h}`, 'about:blank'], { stdio: 'ignore' });
  let ws, port;
  for (let i = 0; i < 100 && !port; i++) { await new Promise(r => setTimeout(r, 100)); try { port = readFileSync(join(udd, 'DevToolsActivePort'), 'utf8').split('\n'); } catch { } }
  if (!port) throw new Error('Chromium ne démarre pas');
  ws = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { const { r, j } = pend.get(m.id); pend.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); } };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; pend.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const cdp = (m, p) => send(m, p, sessionId);
  const close = () => { try { ws.close(); } catch { } proc.kill('SIGKILL'); rmSync(udd, { recursive: true, force: true }); };
  return { cdp, close, pid: proc.pid };
}

async function openPage(b, base, lang, ar) {
  const [w, h] = ar === '9x16' ? [1080, 1920] : [1920, 1080];
  await b.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await b.cdp('Page.enable');
  await b.cdp('Page.navigate', { url: `${base}/index.html?lang=${lang}&ar=${ar}` });
  for (let i = 0; i < 100; i++) {
    const r = await b.cdp('Runtime.evaluate', { expression: 'window.__ready ? window.__ready.then(()=>true) : false', awaitPromise: true, returnByValue: true });
    if (r.result?.value === true) return;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('page non prête');
}
async function shot(b, tMs, file) {
  await b.cdp('Runtime.evaluate', { expression: `window.__seek(${tMs})` });
  const { data } = await b.cdp('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, fromSurface: true });
  writeFileSync(file, Buffer.from(data, 'base64'));
}
const run = (cmd, a, o = {}) => { const r = spawnSync(cmd, a, { encoding: 'utf8', ...o }); if (r.status !== 0) throw new Error(`${cmd} ${a.slice(0, 6).join(' ')}… : ${r.stderr?.slice(-600)}`); return r; };

/* ---------- audio : nappe douce + tics, synthétisé avec ffmpeg (lavfi) ---------- */
function makeAudio(out) {
  // accords (Hz) : Dm9 / Bbmaj7 / Gm9 / A7sus -> doux, 4 accords de 9 s ; tics sur les transitions clés
  const chords = [[146.83, 220.0, 261.63, 329.63], [116.54, 174.61, 220.0, 293.66], [98.0, 196.0, 233.08, 293.66], [110.0, 164.81, 220.0, 293.66]];
  const inputs = []; const filt = []; let n = 0;
  chords.forEach((ch, ci) => ch.forEach((f, k) => {
    const st = ci * 9, g = (0.05 / (1 + k * 0.25)).toFixed(4);
    // chaque note : somme de deux sinus légèrement désaccordés (chorus), enveloppe attaque/relâche de 2 s
    const e = `${g}*(sin(2*PI*${f}*t)+sin(2*PI*${(f * 1.0035).toFixed(3)}*t))*min(1,min(t/2.5,(9-t)/2.5))*(0.85+0.15*sin(2*PI*0.18*t+${k}))`;
    inputs.push('-f', 'lavfi', '-i', `aevalsrc='${e}':d=9:s=44100:c=stereo`);
    filt.push(`[${n}:a]adelay=${st * 1000}|${st * 1000}[p${n}]`); n++;
  }));
  // tics doux : bip court à enveloppe exponentielle, aux instants des transitions
  const ticks = [3.0, 8.0, 10.667, 13.333, 16.0, 18.667, 21.333, 24.0, 27.0, 30.0, 32.0];
  ticks.forEach((tt, k) => {
    const f = [880, 1174.66, 1318.51][k % 3];
    inputs.push('-f', 'lavfi', '-i', `aevalsrc='0.07*sin(2*PI*${f}*t)*exp(-9*t)*min(1,t/0.004)':d=0.8:s=44100:c=stereo`);
    filt.push(`[${n}:a]adelay=${Math.round(tt * 1000)}|${Math.round(tt * 1000)}[p${n}]`); n++;
  });
  const mix = `${filt.join(';')};${Array.from({ length: n }, (_, i) => `[p${i}]`).join('')}amix=inputs=${n}:normalize=0,aecho=0.8:0.6:380|610:0.22|0.14,lowpass=f=5200,atrim=0:${DUR},afade=t=in:st=0:d=2.5,afade=t=out:st=${DUR - 3}:d=3,loudnorm=I=-18:TP=-2:LRA=7[a]`;
  run(FF, ['-y', '-v', 'error', ...inputs, '-filter_complex', mix, '-map', '[a]', '-ar', '44100', '-c:a', 'aac', '-b:a', '160k', out]);
}

async function renderVideo(base, lang, ar, outSilent) {
  const [w, h] = ar === '9x16' ? [1080, 1920] : [1920, 1080];
  const dir = join(FRAMES, `${lang}-${ar}`); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const b = await launch(w, h);
  try {
    await openPage(b, base, lang, ar);
    const N = FPS * DUR; const t0 = Date.now();
    for (let f = 0; f < N; f++) {
      await shot(b, f * 1000 / FPS, join(dir, `f${String(f).padStart(5, '0')}.png`));
      if (f % 180 === 0) console.log(`  ${lang}-${ar} ${f}/${N} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }
  } finally { b.close(); }
  // encodage H.264 yuv420p, 30 fps, faststart (CRF 20 ; plafond de débit pour rester sous 12 Mo)
  run(FF, ['-y', '-v', 'error', '-framerate', String(FPS), '-i', join(dir, 'f%05d.png'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '20',
    '-maxrate', '2400k', '-bufsize', '4800k', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-r', String(FPS), outSilent]);
  return dir;
}

(async () => {
  const srv = await serve(); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    if (opt('stills')) {
      const lang = opt('lang', 'fr'), ar = opt('ar', '16x9'), outdir = opt('outdir', join(FRAMES, 'stills'));
      mkdirSync(outdir, { recursive: true });
      const [w, h] = ar === '9x16' ? [1080, 1920] : [1920, 1080]; const b = await launch(w, h);
      try { await openPage(b, base, lang, ar); const T0 = Date.now(); console.log('prêt'); for (const s of String(opt('stills')).split(',')) { await shot(b, parseFloat(s) * 1000, join(outdir, `${lang}-${ar}-${s}.png`)); if (process.env.TIMING) console.log(s, Date.now() - T0); } } finally { b.close(); }
    } else if (opt('silent')) {
      const lang = opt('lang', 'fr'), ar = opt('ar', '16x9');
      const dir = await renderVideo(base, lang, ar, opt('silent')); rmSync(dir, { recursive: true, force: true });
    } else if (opt('all')) {
      const out = opt('out', '/root/videos/rdvisio'); mkdirSync(out, { recursive: true });
      const audio = join(FRAMES, 'music.m4a'); mkdirSync(FRAMES, { recursive: true });
      if (!opt('nomusic')) makeAudio(audio);
      for (const lang of ['fr', 'en']) for (const ar of ['16x9', '9x16']) {
        const sil = join(FRAMES, `${lang}-${ar}-silent.mp4`), fin = join(out, `rdvisio-${lang}-${ar}.mp4`);
        const dir = await renderVideo(base, lang, ar, sil);
        if (lang === 'fr' && ar === '16x9') {   // affiche (image clé 31,6 s : lockup final) + GIF de 6 s (titre cinétique)
          const b = await launch(1920, 1080);
          try { await openPage(b, base, 'fr', '16x9'); await shot(b, 34000, join(out, 'rdvisio-poster.png')); } finally { b.close(); }
          run(FF, ['-y', '-v', 'error', '-ss', '3', '-t', '6', '-i', sil, '-vf', 'fps=12,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=48[p];[b][p]paletteuse=dither=none', join(out, 'rdvisio-fr.gif')]);
        }
        if (opt('nomusic')) run(FF, ['-y', '-v', 'error', '-i', sil, '-c', 'copy', '-movflags', '+faststart', fin]);
        else run(FF, ['-y', '-v', 'error', '-i', sil, '-i', audio, '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', fin]);
        rmSync(dir, { recursive: true, force: true }); rmSync(sil, { force: true });
        console.log('ok', fin);
      }
      rmSync(FRAMES, { recursive: true, force: true });
    } else console.log('voir l’en-tête du fichier pour l’usage');
  } finally { srv.close(); }
})().catch(e => { console.error(e); process.exit(1); });
