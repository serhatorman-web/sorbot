// "General" yapay zekâ modeli v2 (kullanıcı 05.12 "geliştir"):
//  - Uzun geçmiş: Binance'ten sayfalı çekim (15dk ~60 gün, 1sa ~185 gün, 4sa ~500 gün), diske önbellek (../veri/kl/)
//  - İlerleyen (walk-forward) sınav: her pencerede o ana kadarki bütün veriyle yeniden eğit, sonraki pencereyi hiç görmeden test et
//  - Dönem yönünü ezberlemeyi azaltma: BTC'nin anlık yön/oy özellikleri çıkarıldı; sadece üst zaman dilimi BTC trendi (rejim) kaldı
//  - Adaylar: TrendFlex / MyTeci Apex / Supertrend tetiklerinde (WaveTrend ve B-Xtrender özellik olarak)
// Etiket ve işlem yönetimi trendflex-test.mjs ile aynı. Kullanım: node tools/general-ai2.mjs [tf=15m,1h,4h]
import fs from 'node:fs';
import { config, TF_MS } from '../src/config.js';
import { compute, votes, trendOf } from '../src/analyze.js';

const TFS = (process.argv[2] || '15m,1h,4h').split(',');
const UP = { '15m': ['1h', '4h'], '1h': ['4h', '1d'], '4h': ['1d', '1d'] };
const PAGES = { '15m': 4, '1h': 3, '4h': 2, '1d': 2 };
const HOLD = { '15m': 96, '1h': 72, '4h': 42 };
const WIN = { '15m': 7, '1h': 21, '4h': 60 }; // test penceresi (gün)
const MS = { ...TF_MS, '1d': 864e5 };
const ok = Number.isFinite;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
if (Number(process.env.LIM)) syms.length = Number(process.env.LIM);

// ---- veri (önbellekli, sayfalı) ----
const CDIR = new URL('../../veri/kl/', import.meta.url); fs.mkdirSync(CDIR, { recursive: true });
async function kl(symbol, interval) {
  const f = new URL(`${symbol}_${interval}.json`, CDIR);
  if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 12 * 3600e3) return JSON.parse(fs.readFileSync(f, 'utf8'));
  let rows = []; let end = Date.now();
  for (let p = 0; p < PAGES[interval]; p++) {
    let a;
    for (let t = 0; t < 4; t++) {
      const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=1500&endTime=${end}`);
      if (r.status === 429 || r.status === 418) { console.log('Binance sınır', r.status, 'bekleniyor'); await sleep(60e3); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`); a = await r.json(); break;
    }
    await sleep(700);
    if (!a || !a.length) break; rows = a.concat(rows); end = a[0][0] - 1; if (a.length < 1500) break;
  }
  rows = rows.filter((x) => x[6] < Date.now());
  const k = { t: [], o: [], h: [], l: [], c: [], v: [], qv: [], tbv: [] };
  for (const x of rows) { k.t.push(x[0]); k.o.push(+x[1]); k.h.push(+x[2]); k.l.push(+x[3]); k.c.push(+x[4]); k.v.push(+x[5]); k.qv.push(+x[7]); k.tbv.push(+x[9]); }
  k.livePrice = k.c[k.c.length - 1];
  fs.writeFileSync(f, JSON.stringify(k));
  return k;
}
const need = [...new Set(TFS.flatMap((t) => [t, ...UP[t]]))];
async function load(s) { const o = {}; for (const tf of need) o[tf] = compute(await kl(s, tf)); return o; }
const idxAt = (ind, tf, closeT) => { const t = ind.k.t; let lo = 0, hi = t.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] + MS[tf] <= closeT) { r = m; lo = m + 1; } else hi = m - 1; } return r; };

function trade(k, ind, i, dir, H) {
  const a = ind.atr[i]; const entry = k.c[i]; const end = Math.min(k.c.length, i + 1 + H);
  if (end - i - 1 < H) return null;
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
  const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
  let stop = entry - dir * dist, hit = 0, r = 0, done = false;
  for (let j = i + 1; j < end && !done; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
    while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += 1 / 3 * hit; stop = entry; } else break; }
    if (hit === 3) done = true;
  }
  if (!done) { const lc = k.c[end - 1]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0 };
}
const SYS = ['tf', 'ax', 'st', 'wt', 'bx'];
function triggers(ind) {
  const n = ind.k.c.length; const { wt1, wt2 } = ind.wt; const sd = ind.st.dir;
  const g = Object.fromEntries(SYS.map((s) => [s, new Int8Array(n)]));
  for (let i = 1; i < n; i++) {
    g.tf[i] = ind.tflex.signal[i] || 0; g.ax[i] = ind.apex.signal[i] || 0; g.bx[i] = ind.bx.signal[i] || 0;
    g.st[i] = sd[i] && sd[i - 1] && sd[i] !== sd[i - 1] ? sd[i] : 0;
    g.wt[i] = wt1[i] > wt2[i] && wt1[i - 1] <= wt2[i - 1] ? 1 : wt1[i] < wt2[i] && wt1[i - 1] >= wt2[i - 1] ? -1 : 0;
  }
  return g;
}
let FEAT = null;
let BTC = null;
function features(tf, D, i, dir, trg) {
  const ind = D[tf]; const k = ind.k; const c = k.c[i]; const a = ind.atr[i]; const ct = k.t[i] + MS[tf];
  const f = {};
  for (const v of votes(ind, i, 0, 'BTC')) if (v.name !== 'BTC') f['oy_' + v.name] = v.vote * dir;
  f.oy_toplam = Object.values(f).reduce((x, y) => x + y, 0);
  f.trend_kendi = trendOf(ind, i) * dir;
  UP[tf].forEach((u, n) => { const j = idxAt(D[u], u, ct); f['trend_ust' + (n + 1)] = j > 50 ? trendOf(D[u], j) * dir : 0; });
  const u2 = UP[tf][1]; const bj = idxAt(BTC[u2], u2, ct); f.btc_rejim = bj > 50 ? trendOf(BTC[u2], bj) * dir : 0;
  let cnt = 0; for (const sy of SYS) { const x = [i, i - 1, i - 2].some((j) => trg[sy][j] === dir) ? 1 : 0; f['tetik_' + sy] = x; cnt += x; }
  f.tetik_sayi = cnt; f.tetik_ters = SYS.reduce((x, sy) => x + ([i, i - 1, i - 2].some((j) => trg[sy][j] === -dir) ? 1 : 0), 0);
  f.rsi = ((ind.rsi[i] - 50) * dir) / 50; f.stoch = ((ind.stoch.k[i] - 50) * dir) / 50;
  f.macd_hist = ok(ind.macd.hist[i]) && a ? (ind.macd.hist[i] * dir) / a : 0;
  f.macd_ivme = ok(ind.macd.hist[i - 1]) && a ? ((ind.macd.hist[i] - ind.macd.hist[i - 1]) * dir) / a : 0;
  f.wt = (ind.wt.wt1[i] * dir) / 60; f.wt_fark = ((ind.wt.wt1[i] - ind.wt.wt2[i]) * dir) / 10;
  f.cci = ((ind.cci[i] || 0) * dir) / 200;
  f.ema50_uzak = a ? ((c - ind.ema50[i]) * dir) / a : 0; f.ema200_uzak = a && ok(ind.ema200[i]) ? ((c - ind.ema200[i]) * dir) / a : 0;
  f.volatilite = (a / c) * 100; f.hacim = ind.volSma[i] ? Math.log((k.v[i] + 1e-9) / ind.volSma[i]) : 0;
  f.alici = k.v[i] ? (k.tbv[i] / k.v[i] - 0.5) * dir : 0;
  f.getiri10 = a ? ((c - k.c[i - 10]) * dir) / a : 0; f.getiri50 = a ? ((c - k.c[i - 50]) * dir) / a : 0;
  const hh = Math.max(...k.h.slice(i - 49, i + 1)), ll = Math.min(...k.l.slice(i - 49, i + 1));
  f.aralik = hh > ll ? (dir === 1 ? (c - ll) / (hh - ll) : (hh - c) / (hh - ll)) : 0.5;
  f.mum = a ? ((c - k.o[i]) * dir) / a : 0;
  if (!FEAT) FEAT = Object.keys(f);
  return Float32Array.from(FEAT.map((x) => (ok(f[x]) ? f[x] : 0)));
}

// ---- veri seti ----
const t0 = Date.now();
BTC = await load('BTCUSDT');
const DATA = Object.fromEntries(TFS.map((t) => [t, []]));
let done = 0;
for (const s of syms) {
  try {
    const D = await load(s);
    for (const tf of TFS) {
      const ind = D[tf]; const n = ind.k.c.length; if (n < 400) continue; const trg = triggers(ind);
      for (let i = 250; i < n - 1; i++) for (const dir of [1, -1]) {
        if (trg.tf[i] !== dir && trg.ax[i] !== dir && trg.st[i] !== dir) continue;
        const res = trade(ind.k, ind, i, dir, HOLD[tf]); if (!res) continue;
        DATA[tf].push({ t: ind.k.t[i], x: features(tf, D, i, dir, trg), r: res.r, win: res.win, tf: trg.tf[i] === dir });
      }
    }
  } catch (e) { console.log(s, e.message); }
  if (++done % 25 === 0) console.log(`  veri: ${done}/${syms.length} sembol · ${((Date.now() - t0) / 60e3).toFixed(1)} dk`);
}

// ---- model: histogram gradient boosting (lojistik), satır alt örnekleme ----
function fitGBM(X, y, { rounds = 150, lr = 0.05, depth = 3, minLeaf = 300, bins = 32, sub = 0.5 } = {}) {
  const n = X.length, m = X[0].length;
  const cuts = []; const B = [];
  for (let j = 0; j < m; j++) {
    const v = Float32Array.from(X, (r) => r[j]).sort(); const c = []; for (let b = 1; b < bins; b++) c.push(v[Math.floor((b * n) / bins)]);
    const cu = [...new Set(c)]; cuts.push(cu);
    const col = new Uint8Array(n); for (let i = 0; i < n; i++) { const x = X[i][j]; let lo = 0, hi = cu.length; while (lo < hi) { const md = (lo + hi) >> 1; if (x > cu[md]) lo = md + 1; else hi = md; } col[i] = lo; } B.push(col);
  }
  const pos = y.reduce((a, b) => a + b, 0); const p0 = Math.log(pos / (n - pos));
  const F = new Float64Array(n).fill(p0); const g = new Float64Array(n), h = new Float64Array(n); const trees = [];
  const pred = (nd, r) => (nd.l ? (r[nd.j] <= nd.t ? pred(nd.l, r) : pred(nd.r, r)) : nd.v);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let it = 0; it < rounds; it++) {
    for (let i = 0; i < n; i++) { const p = 1 / (1 + Math.exp(-F[i])); g[i] = p - y[i]; h[i] = Math.max(p * (1 - p), 1e-6); }
    const rows = []; for (let i = 0; i < n; i++) if (rnd() < sub) rows.push(i);
    const build = (idx, d) => {
      let G = 0, Hs = 0; for (const i of idx) { G += g[i]; Hs += h[i]; }
      const leaf = { v: (-G / (Hs + 1)) * lr };
      if (d >= depth || idx.length < 2 * minLeaf) return leaf;
      let best = null;
      for (let j = 0; j < m; j++) {
        const nb = cuts[j].length + 1; const gb = new Float64Array(nb), hb = new Float64Array(nb), cb = new Int32Array(nb); const col = B[j];
        for (const i of idx) { const b = col[i]; gb[b] += g[i]; hb[b] += h[i]; cb[b]++; }
        let gl = 0, hl = 0, cl = 0;
        for (let b = 0; b < nb - 1; b++) {
          gl += gb[b]; hl += hb[b]; cl += cb[b]; const cr = idx.length - cl; if (cl < minLeaf || cr < minLeaf) continue;
          const gr = G - gl, hr = Hs - hl; const gain = (gl * gl) / (hl + 1) + (gr * gr) / (hr + 1) - (G * G) / (Hs + 1);
          if (!best || gain > best.gain) best = { gain, j, b };
        }
      }
      if (!best || best.gain <= 0) return leaf;
      const L = [], R = []; const col = B[best.j]; for (const i of idx) (col[i] <= best.b ? L : R).push(i);
      return { j: best.j, t: cuts[best.j][best.b], l: build(L, d + 1), r: build(R, d + 1), gain: best.gain };
    };
    const tree = build(rows, 0); trees.push(tree);
    for (let i = 0; i < n; i++) F[i] += pred(tree, X[i]);
  }
  const imp = new Float64Array(m); const walk = (nd) => { if (nd.l) { imp[nd.j] += nd.gain; walk(nd.l); walk(nd.r); } }; trees.forEach(walk);
  return { p0, trees, imp, predict: (r) => 1 / (1 + Math.exp(-(p0 + trees.reduce((a, t) => a + pred(t, r), 0)))) };
}

// ---- ilerleyen sınav ----
const avg = (a, f) => (a.length ? a.reduce((t, x) => t + f(x), 0) / a.length : NaN);
const out = {};
for (const tf of TFS) {
  const all = DATA[tf].sort((a, b) => a.t - b.t); if (all.length < 3000) { console.log(tf, 'az veri', all.length); continue; }
  const first = all[0].t, last = all[all.length - 1].t; const gap = HOLD[tf] * MS[tf]; const W = WIN[tf] * 864e5;
  let start = first + (last - first) * 0.4; const tests = []; const wins = [];
  const imp = new Float64Array(FEAT.length);
  while (start < last) {
    const tr = all.filter((d) => d.t < start - gap); const te = all.filter((d) => d.t >= start && d.t < start + W);
    if (te.length && tr.length > 2000) {
      const model = fitGBM(tr.map((d) => d.x), tr.map((d) => (d.r > 0 ? 1 : 0)));
      model.imp.forEach((v, j) => (imp[j] += v));
      const ps = tr.map((d) => model.predict(d.x)).sort((a, b) => b - a);
      const th = { 20: ps[Math.floor(ps.length * 0.2)], 10: ps[Math.floor(ps.length * 0.1)], 5: ps[Math.floor(ps.length * 0.05)] };
      for (const d of te) { d.p = model.predict(d.x); d.q = d.p >= th[5] ? 5 : d.p >= th[10] ? 10 : d.p >= th[20] ? 20 : 100; tests.push(d); }
      wins.push({ from: start, te });
    }
    start += W;
  }
  const days = (tests[tests.length - 1].t - tests[0].t) / 864e5;
  console.log(`\n=== ${tf} · ${all.length} aday · ilerleyen sınav: ${wins.length} pencere × ${WIN[tf]} gün = ${days.toFixed(0)} gün görülmemiş veri (${new Date(tests[0].t).toISOString().slice(0, 10)} → ${new Date(tests[tests.length - 1].t).toISOString().slice(0, 10)}) ===`);
  const line = (nm, a) => console.log(`${nm.padEnd(30)} sinyal ${String(a.length).padStart(6)} (günde ${(a.length / days).toFixed(0).padStart(4)}) · ort R ${avg(a, (d) => d.r).toFixed(3).padStart(6)} · TP1 %${(100 * avg(a, (d) => +d.win)).toFixed(0)}`);
  line('Tüm adaylar (TF+Apex+ST)', tests); line('TrendFlex (hass.3)', tests.filter((d) => d.tf));
  for (const q of [20, 10, 5]) line(`General en iyi %${q}`, tests.filter((d) => d.q <= q));
  for (const q of [10, 5]) line(`General %${q} + TrendFlex`, tests.filter((d) => d.q <= q && d.tf));
  // pencere pencere tutarlılık
  const per = wins.map((w) => { const a = w.te.filter((d) => d.q <= 10), b = w.te.filter((d) => d.tf); return `${new Date(w.from).toISOString().slice(5, 10)}: G10 ${avg(a, (d) => d.r).toFixed(2)} (${a.length}) / TF ${avg(b, (d) => d.r).toFixed(2)}`; });
  console.log('Pencere pencere (General en iyi %10 / TrendFlex ort R): ' + per.join(' · '));
  const gWin = wins.filter((w) => avg(w.te.filter((d) => d.q <= 10), (d) => d.r) > avg(w.te.filter((d) => d.tf), (d) => d.r)).length;
  console.log(`General %10, TrendFlex'i ${wins.length} pencerenin ${gWin}'inde geçti`);
  const top = [...imp].map((v, j) => [FEAT[j], v]).sort((a, b) => b[1] - a[1]).slice(0, 12); const tot = top.reduce((a, b) => a + b[1], 0);
  console.log('En önemli özellikler: ' + top.map(([nm, v]) => `${nm} %${((100 * v) / tot).toFixed(0)}`).join(', '));
  out[tf] = { n: all.length };
}
console.log(`\nToplam süre ${((Date.now() - t0) / 60e3).toFixed(1)} dk`);
