// "General" yapay zekâ modeli (kullanıcı 05.12): her olası setup anında bütün tekniklere birlikte bakar ve
// geçmişten öğrendiği başarı olasılığını verir. Model: gradient boosted karar ağaçları (lojistik kayıp, histogram tabanlı).
// Aday anlar: TrendFlex / MyTeci Apex / Supertrend dönüşü / WaveTrend yuvarlağı / B-Xtrender noktası (son 3 mumda aynı yön).
// Özellikler: 20 indikatör oyu, kendi + üst zaman dilimi trendleri, BTC trendi ve oyları, tetik sistemleri, RSI/Stoch/MACD/WT/CCI
// değerleri, EMA50/EMA200 uzaklığı (ATR), volatilite, hacim, alıcı oranı, son getiriler, 50 mumluk aralıktaki konum, saat.
// Etiket: trendflex-test.mjs ile aynı işlem yönetimi (TP 1/2/3R, stop son 10 mum dibi/tepesi, %0.1 maliyet) → R > 0 mı.
// Dürüst sınav: zamana göre ilk %60 eğitim, araya işlem süresi kadar boşluk, son %40 hiç görülmemiş test.
// Kullanım: node tools/general-ai.mjs [tf=15m,1h,4h]
import fs from 'node:fs';
import { config, TF_MS } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, votes, trendOf } from '../src/analyze.js';

const TFS = (process.argv[2] || '15m,1h,4h').split(',');
const UP = { '15m': ['1h', '4h'], '1h': ['4h', '1d'], '4h': ['1d', '1d'] };
const HOLD = { '15m': 96, '1h': 72, '4h': 42 };
const MS = { ...TF_MS, '1d': 864e5 };
const ok = Number.isFinite;
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }

if (Number(process.env.LIM)) syms.length = Number(process.env.LIM); // hızlı deneme için
// ---- veri ----
const need = [...new Set(TFS.flatMap((t) => [t, ...UP[t]]))];
const cache = new Map();
async function load(s) {
  const o = {};
  for (const tf of need) { o[tf] = compute(await B.klines(s, tf, 1500)); await new Promise((r) => setTimeout(r, 250)); }
  return o;
}
const btc = await load('BTCUSDT');
const idxAt = (ind, tf, closeT) => { // closeT anında kapanmış son mum
  const t = ind.k.t; let lo = 0, hi = t.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] + MS[tf] <= closeT) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
};

function trade(k, ind, i, dir, H) {
  const a = ind.atr[i]; const entry = k.c[i];
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
  const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
  let stop = entry - dir * dist, hit = 0, r = 0, done = false; const end = Math.min(k.c.length, i + 1 + H);
  if (end - i - 1 < H) return null; // sonucu henüz belli değil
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
  const g = Object.fromEntries(SYS.map((s) => [s, new Array(n).fill(0)]));
  for (let i = 1; i < n; i++) {
    g.tf[i] = ind.tflex.signal[i] || 0; g.ax[i] = ind.apex.signal[i] || 0; g.bx[i] = ind.bx.signal[i] || 0;
    g.st[i] = sd[i] && sd[i - 1] && sd[i] !== sd[i - 1] ? sd[i] : 0;
    g.wt[i] = wt1[i] > wt2[i] && wt1[i - 1] <= wt2[i - 1] ? 1 : wt1[i] < wt2[i] && wt1[i - 1] >= wt2[i - 1] ? -1 : 0;
  }
  return g;
}

let FEAT = null;
function features(tf, s, D, i, dir, trg) {
  const ind = D[tf]; const k = ind.k; const c = k.c[i]; const a = ind.atr[i]; const ct = k.t[i] + MS[tf];
  const bi = idxAt(btc[tf], tf, ct); const bt = bi > 50 ? trendOf(btc[tf], bi) : 0;
  const f = {};
  for (const v of votes(ind, i, bt, 'BTC')) f['oy_' + v.name] = v.vote * dir;
  f.oy_toplam = Object.values(f).reduce((x, y) => x + y, 0);
  f.trend_kendi = trendOf(ind, i) * dir;
  UP[tf].forEach((u, n) => { const j = idxAt(D[u], u, ct); f['trend_ust' + (n + 1)] = j > 50 ? trendOf(D[u], j) * dir : 0; });
  f.btc_trend = bt * dir;
  if (bi > 50) { const bv = votes(btc[tf], bi, 0, 'BTC'); f.btc_oy = bv.reduce((x, v) => x + v.vote, 0) * dir / bv.length; } else f.btc_oy = 0;
  const bu = idxAt(btc[UP[tf][0]], UP[tf][0], ct); f.btc_trend_ust = bu > 50 ? trendOf(btc[UP[tf][0]], bu) * dir : 0;
  let cnt = 0; for (const sy of SYS) { const x = [i, i - 1, i - 2].some((j) => trg[sy][j] === dir) ? 1 : 0; f['tetik_' + sy] = x; cnt += x; }
  f.tetik_sayi = cnt;
  f.tetik_ters = SYS.reduce((x, sy) => x + ([i, i - 1, i - 2].some((j) => trg[sy][j] === -dir) ? 1 : 0), 0);
  f.rsi = ((ind.rsi[i] - 50) * dir) / 50;
  f.stoch = ((ind.stoch.k[i] - 50) * dir) / 50;
  f.macd_hist = ok(ind.macd.hist[i]) && a ? (ind.macd.hist[i] * dir) / a : 0;
  f.macd_ivme = ok(ind.macd.hist[i - 1]) && a ? ((ind.macd.hist[i] - ind.macd.hist[i - 1]) * dir) / a : 0;
  f.wt = (ind.wt.wt1[i] * dir) / 60;
  f.wt_fark = ((ind.wt.wt1[i] - ind.wt.wt2[i]) * dir) / 10;
  f.cci = ((ind.cci[i] || 0) * dir) / 200;
  f.ema50_uzak = a ? ((c - ind.ema50[i]) * dir) / a : 0;
  f.ema200_uzak = a && ok(ind.ema200[i]) ? ((c - ind.ema200[i]) * dir) / a : 0;
  f.volatilite = (a / c) * 100;
  f.hacim = ind.volSma[i] ? Math.log((k.v[i] + 1e-9) / ind.volSma[i]) : 0;
  f.alici = k.v[i] ? ((k.tbv[i] / k.v[i] - 0.5) * dir) : 0;
  f.getiri10 = a ? ((c - k.c[i - 10]) * dir) / a : 0;
  f.getiri50 = a ? ((c - k.c[i - 50]) * dir) / a : 0;
  const hh = Math.max(...k.h.slice(i - 49, i + 1)), ll = Math.min(...k.l.slice(i - 49, i + 1));
  f.aralik = hh > ll ? (dir === 1 ? (c - ll) / (hh - ll) : (hh - c) / (hh - ll)) : 0.5;
  f.mum = a ? ((c - k.o[i]) * dir) / a : 0;
  if (!FEAT) FEAT = Object.keys(f);
  return FEAT.map((x) => (ok(f[x]) ? f[x] : 0));
}

const DATA = Object.fromEntries(TFS.map((t) => [t, []]));
await B.pool(syms, 2, async (s) => {
  try {
    const D = await load(s);
    for (const tf of TFS) {
      const ind = D[tf]; const n = ind.k.c.length; if (n < 400) continue;
      const trg = triggers(ind);
      for (let i = 250; i < n - 1; i++) {
        for (const dir of [1, -1]) {
          if (!SYS.some((sy) => trg[sy][i] === dir)) continue; // sadece bu mumda bir sistem tetiklendiyse aday
          const res = trade(ind.k, ind, i, dir, HOLD[tf]); if (!res) continue;
          DATA[tf].push({ s, t: ind.k.t[i], dir, x: features(tf, s, D, i, dir, trg), r: res.r, win: res.win, tf: trg.tf[i] === dir });
        }
      }
    }
  } catch (e) { console.log(s, e.message); }
});

// ---- model: histogram tabanlı gradient boosting (lojistik) ----
function fitGBM(X, y, { rounds = 200, lr = 0.05, depth = 3, minLeaf = 200, bins = 24 } = {}) {
  const n = X.length, m = X[0].length;
  const cuts = []; for (let j = 0; j < m; j++) { const v = X.map((r) => r[j]).sort((a, b) => a - b); const c = []; for (let b = 1; b < bins; b++) c.push(v[Math.floor((b * n) / bins)]); cuts.push([...new Set(c)]); }
  const bin = X.map((r) => r.map((v, j) => { const c = cuts[j]; let b = 0; while (b < c.length && v > c[b]) b++; return b; }));
  const p0 = Math.log(y.reduce((a, b) => a + b, 0) / (n - y.reduce((a, b) => a + b, 0)));
  const F = new Float64Array(n).fill(p0); const trees = [];
  for (let it = 0; it < rounds; it++) {
    const g = new Float64Array(n), h = new Float64Array(n);
    for (let i = 0; i < n; i++) { const p = 1 / (1 + Math.exp(-F[i])); g[i] = p - y[i]; h[i] = Math.max(p * (1 - p), 1e-6); }
    const build = (idx, d) => {
      let G = 0, Hs = 0; for (const i of idx) { G += g[i]; Hs += h[i]; }
      const leaf = { v: (-G / (Hs + 1)) * lr };
      if (d >= depth || idx.length < 2 * minLeaf) return leaf;
      let best = null;
      for (let j = 0; j < m; j++) {
        const nb = cuts[j].length + 1; const gb = new Float64Array(nb), hb = new Float64Array(nb), cb = new Int32Array(nb);
        for (const i of idx) { const b = bin[i][j]; gb[b] += g[i]; hb[b] += h[i]; cb[b]++; }
        let gl = 0, hl = 0, cl = 0;
        for (let b = 0; b < nb - 1; b++) {
          gl += gb[b]; hl += hb[b]; cl += cb[b]; const gr = G - gl, hr = Hs - hl, cr = idx.length - cl;
          if (cl < minLeaf || cr < minLeaf) continue;
          const gain = (gl * gl) / (hl + 1) + (gr * gr) / (hr + 1) - (G * G) / (Hs + 1);
          if (!best || gain > best.gain) best = { gain, j, b };
        }
      }
      if (!best || best.gain <= 0) return leaf;
      const L = [], R = []; for (const i of idx) (bin[i][best.j] <= best.b ? L : R).push(i);
      return { j: best.j, t: best.b < cuts[best.j].length ? cuts[best.j][best.b] : Infinity, l: build(L, d + 1), r: build(R, d + 1), gain: best.gain };
    };
    const tree = build([...Array(n).keys()], 0); trees.push(tree);
    const pred = (nd, r) => (nd.l ? (r[nd.j] <= nd.t ? pred(nd.l, r) : pred(nd.r, r)) : nd.v);
    for (let i = 0; i < n; i++) F[i] += pred(tree, X[i]);
  }
  const pred = (nd, r) => (nd.l ? (r[nd.j] <= nd.t ? pred(nd.l, r) : pred(nd.r, r)) : nd.v);
  const imp = new Float64Array(m); const walk = (nd) => { if (nd.l) { imp[nd.j] += nd.gain; walk(nd.l); walk(nd.r); } }; trees.forEach(walk);
  return { p0, trees, predict: (r) => 1 / (1 + Math.exp(-(p0 + trees.reduce((a, t) => a + pred(t, r), 0)))), imp };
}

const avg = (a, f) => (a.length ? a.reduce((t, x) => t + f(x), 0) / a.length : NaN);
const out = {};
for (const tf of TFS) {
  const all = DATA[tf].sort((a, b) => a.t - b.t); if (all.length < 2000) { console.log(tf, 'az veri', all.length); continue; }
  const cut = all[Math.floor(all.length * 0.6)].t; const gap = HOLD[tf] * MS[tf];
  const tr = all.filter((d) => d.t < cut), te = all.filter((d) => d.t >= cut + gap);
  const model = fitGBM(tr.map((d) => d.x), tr.map((d) => (d.r > 0 ? 1 : 0)));
  for (const d of te) d.p = model.predict(d.x);
  const days = (te[te.length - 1].t - te[0].t) / 864e5;
  const thr = [...tr.map((d) => model.predict(d.x))].sort((a, b) => b - a); // eşikler eğitimden (sızıntı yok)
  console.log(`\n=== ${tf} · eğitim ${tr.length} aday (${new Date(tr[0].t).toISOString().slice(0, 10)} → ${new Date(cut).toISOString().slice(0, 10)}) · test ${te.length} aday, ${days.toFixed(1)} gün ===`);
  const line = (nm, a) => console.log(`${nm.padEnd(34)} sinyal ${String(a.length).padStart(6)} (günde ${(a.length / days).toFixed(0).padStart(4)}) · ort R ${avg(a, (d) => d.r).toFixed(3).padStart(6)} · R>0 %${(100 * avg(a, (d) => +(d.r > 0))).toFixed(0)} · TP1 %${(100 * avg(a, (d) => +d.win)).toFixed(0)}`);
  line('Tüm adaylar (filtresiz)', te);
  line('TrendFlex (hass.3, karşılaştırma)', te.filter((d) => d.tf));
  for (const q of [0.3, 0.2, 0.1, 0.05, 0.02]) { const th = thr[Math.floor(thr.length * q)]; line(`General: en iyi %${q * 100} (p ≥ ${th.toFixed(3)})`, te.filter((d) => d.p >= th)); }
  for (const q of [0.1, 0.05]) { const th = thr[Math.floor(thr.length * q)]; line(`General %${q * 100} + TrendFlex birlikte`, te.filter((d) => d.p >= th && d.tf)); }
  const imp = [...model.imp].map((v, j) => [FEAT[j], v]).sort((a, b) => b[1] - a[1]).slice(0, 12); const tot = imp.reduce((a, b) => a + b[1], 0);
  console.log('En önemli özellikler: ' + imp.map(([n, v]) => `${n} %${((100 * v) / tot).toFixed(0)}`).join(', '));
  out[tf] = { feat: FEAT, p0: model.p0, trees: model.trees, thr: { 10: thr[Math.floor(thr.length * 0.1)], 5: thr[Math.floor(thr.length * 0.05)], 2: thr[Math.floor(thr.length * 0.02)] } };
}
fs.mkdirSync(new URL('../../veri/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../../veri/general-model.json', import.meta.url), JSON.stringify(out));
