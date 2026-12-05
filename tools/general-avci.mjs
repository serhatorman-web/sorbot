// "General AVCI" — bağımsız yapay zekâ indikatörü (kullanıcı 05.12: "hedefi trendflex olmayacak, avcı olacak, piyasa ve kripto uzmanı").
//  - Hiçbir indikatörün sinyalini beklemez: her mumu (15dk'da 2 mumda bir) iki yönde kendisi tarar, setup'ı kendisi bulur
//  - Bütün teknikler özellik: 19 indikatör oyu, çoklu zaman dilimi trendi, BTC rejimi, 5 sinyal sisteminin durumu, momentum değerleri,
//    kırılım (20/50 mum tepe-dip), sıkışma (Bollinger genişliği yüzdeliği), hacim patlaması, alıcı baskısı, volatilite, konum
//  - Uzun geçmiş (sayfalı, diske önbellek), ilerleyen sınav: her pencerede o ana kadarki veriyle yeniden eğit, sonrakini görmeden test et
//  - Testte aynı coin/yönde art arda sinyal yok (bekleme süresi); TrendFlex sadece kıyas
// Etiket ve işlem yönetimi trendflex-test.mjs ile aynı. Kullanım: node tools/general-avci.mjs [tf=15m,1h,4h]
import fs from 'node:fs';
import { config, TF_MS } from '../src/config.js';
import { compute, votes, trendOf } from '../src/analyze.js';
import * as I from '../src/indicators.js';
import { srPlan } from '../src/levels.js';
import { avciFeatures, teknikPuan, ajanMasasi, AJANLAR, SETUP_KOD, vector, liqMap, last, ret, triggers, AVCI_SYS, BARS24, UP, MS } from '../src/avci.js';

const TFS = (process.argv[2] || '15m,1h,4h').split(',');
const PAGES = { '15m': 4, '1h': 3, '4h': 2, '1d': 2 };
const HOLD = { '15m': 96, '1h': 72, '4h': 42 };
const DROP = (process.env.DROP || '').split(',').filter(Boolean);
const EK = process.env.EK !== '0'; const SON30 = process.env.SON30 === '1';
const WIN = SON30 ? { '15m': 3, '1h': 4, '4h': 6 } : { '15m': 7, '1h': 21, '4h': 60 }; // test penceresi (gün)
const STEP = { '15m': 2, '1h': 1, '4h': 1 }; // aday seyreltme
const COOL = { '15m': 16, '1h': 8, '4h': 6 }; // testte aynı coin/yönde yeni sinyal için beklenecek mum
const MAXTR = 90000; // eğitimde en fazla örnek (rastgele alt örnek)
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
const rd = (u) => { try { return fs.existsSync(u) ? JSON.parse(fs.readFileSync(u, 'utf8')) : null; } catch { return null; } };
function loadEk(s) { const fu = rd(new URL(`../../veri/fut/${s}.json`, import.meta.url)); const sp = {}; for (const tf of ['15m', '1h', '4h']) { const x = rd(new URL(`../../veri/spot/${s}_${tf}.json`, import.meta.url)); if (x && x.t.length) { x.ix = new Map(x.t.map((t, j) => [t, j])); sp[tf] = x; } }
  return { fu: fu && fu.oi.t.length > 50 ? fu : null, sp, liq: fu && fu.oi.t.length > 50 ? liqMap(fu.oi) : null }; }
async function load(s) { const o = {}; for (const tf of need) o[tf] = compute(await kl(s, tf)); if (EK) o._ek = loadEk(s); return o; }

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
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0, stopPct: (dist / entry) * 100 };
}
const HEAT = {};
// 9. grup: makro radar (Yahoo Finance 1 saatlik, ~2 yıl): Nasdaq vadeli, Nvidia, çip endeksi SOX, dolar endeksi DXY,
// spot BTC/ETH ETF'leri IBIT/ETHA (gerçek ETF giriş-çıkış verisi ücretsiz alınamadı → işlem hacmi ve fiyat tepkisi vekil olarak)
const MAKRO_SEMBOL = { nq: 'NQ=F', nvda: 'NVDA', sox: '^SOX', dxy: 'DX-Y.NYB', ibit: 'IBIT', etha: 'ETHA' };
const MAKRO = {};
async function makroYukle() {
  const dir = new URL('../../veri/makro/', import.meta.url); fs.mkdirSync(dir, { recursive: true });
  for (const [ad, sy] of Object.entries(MAKRO_SEMBOL)) {
    const fl = new URL(`${ad}.json`, dir); let x = null;
    if (fs.existsSync(fl) && Date.now() - fs.statSync(fl).mtimeMs < 12 * 3600e3) x = JSON.parse(fs.readFileSync(fl, 'utf8'));
    else { try { const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sy)}?interval=1h&period1=${Math.floor(Date.now() / 1000) - 720 * 86400}&period2=${Math.floor(Date.now() / 1000)}&includePrePost=true`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        const j = (await r.json()).chart.result[0]; const q = j.indicators.quote[0]; x = { t: [], c: [], v: [] };
        j.timestamp.forEach((t, n) => { if (Number.isFinite(q.close[n])) { x.t.push(t * 1000 + 3600e3); x.c.push(q.close[n]); x.v.push(q.volume[n] || 0); } }); // t = mum kapanışı
        fs.writeFileSync(fl, JSON.stringify(x)); } catch (e) { console.log('makro', ad, e.message); } await sleep(800); }
    if (x && x.t.length) MAKRO[ad] = x;
  }
  console.log('  makro radar:', Object.entries(MAKRO).map(([a, x]) => `${a} ${x.t.length}`).join(', '));
}
let FEAT = null;
let BTC = null;
const CTX = { BTC: null, HEAT, MAKRO, EK };
let SON_LQ = null; // likidasyon haritası: [hedef3, risk3, hedef8, risk8] (vadeli verisi olan son 30 gün)
let SON_TK = 0;
let SON_VO = 0; // stop dışındaki vetolar (RSI aşırılık, fonlama)
let SON_AJAN = null; // son features çağrısının ajan oyları (DROP'tan önce, tüm özelliklerle)
function features(tf, D, i, dir, trg, stopPct = 0) {
  const f = avciFeatures(CTX, tf, D, i, dir, trg);
  SON_LQ = Number.isFinite(f.likit_hedef8) ? [f.likit_hedef3, f.likit_risk3, f.likit_hedef8, f.likit_risk8, f.likit_hedef3_24, f.likit_risk3_24, f.likit_hedef8_24, f.likit_risk8_24, f.likit_supurme4 ?? 0, f.likit_supurme_mik4 ?? 0, f.likit_supurme8 ?? 0, f.likit_supurme_mik8 ?? 0] : null;
  SON_TK = teknikPuan(f);
  SON_VO = ajanMasasi(f, 0, null, tf).veto.length ? 1 : 0;
  { const m = ajanMasasi(f, stopPct, null, tf); SON_AJAN = Int8Array.from([...AJANLAR.map((k) => m.o[k]), m.veto.length ? 1 : 0, m.setup.tip ? SETUP_KOD[m.setup.tip] : m.setup.kovalama ? -1 : 0]); }
  for (const p of DROP) for (const key of Object.keys(f)) if (key.startsWith(p)) delete f[key]; // DROP=önek1,önek2 → bu özellikleri çıkar
  if (!FEAT) FEAT = Object.keys(f);
  return vector(f, FEAT);
}

// ---- veri seti ----
const t0 = Date.now();
// 1. geçiş: tüm coinlerin RSI'ı ve 24s getirisi → piyasa ısı haritası (sadece önbellekteki mumlardan, hızlı)
if (EK) await makroYukle();
for (const tf of TFS) HEAT[tf] = new Map();
for (const s of syms) { try { for (const tf of TFS) { const k = await kl(s, tf); const r = I.rsi(k.c, 14); const M = HEAT[tf];
  for (let i = BARS24[tf]; i < k.c.length; i++) { if (!ok(r[i])) continue; let e = M.get(k.t[i]); if (!e) M.set(k.t[i], (e = { n: 0, ob: 0, os: 0, rs: 0, rt: 0 })); e.n++; e.ob += r[i] > 70; e.os += r[i] < 30; e.rs += r[i]; e.rt += ret(k, i, BARS24[tf]); } } } catch (e) { console.log(s, e.message); } }
console.log(`  ısı haritası hazır · ${((Date.now() - t0) / 60e3).toFixed(1)} dk`);
BTC = await load('BTCUSDT'); CTX.BTC = BTC;
const DATA = Object.fromEntries(TFS.map((t) => [t, []]));
let done = 0;
for (const s of syms) {
  try {
    const D = await load(s);
    for (const tf of TFS) {
      const ind = D[tf]; const n = ind.k.c.length; if (n < 400) continue; const trg = triggers(ind);
      for (let i = 250; i < n - 1; i++) for (const dir of [1, -1]) {
        if (SON30 && ind.k.t[i] < Date.now() - 30 * 864e5) continue;
        if (STEP[tf] > 1 && i % STEP[tf] && !AVCI_SYS.some((sy) => trg[sy][i]) && !ind.ssl.signal[i]) continue; // her mum değil, 15dk'da yarısı (tetik mumları hep dahil)
        const res = trade(ind.k, ind, i, dir, HOLD[tf]); if (!res) continue;
        DATA[tf].push({ s, dir, t: ind.k.t[i], x: features(tf, D, i, dir, trg, res.stopPct), ag: SON_AJAN, lq: SON_LQ, tk: SON_TK, vo: SON_VO, ssl: ind.ssl.signal[i] === dir, r: res.r, win: res.win, tf: trg.tf[i] === dir });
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

// ---- EXPORT=TH: canlı modeli değiştirmeden %10/%20 eşiklerini ekle (kullanıcı 05.12: avcı daha geniş havuz bulsun, masa elesin) ----
if (process.env.EXPORT === 'TH') {
  const { predict } = await import('../src/avci.js');
  const M = JSON.parse(fs.readFileSync(new URL('../src/avci-model.json', import.meta.url), 'utf8'));
  for (const tf of TFS) {
    const m = M.tf[tf]; if (m.feat.join() !== FEAT.join()) throw new Error(tf + ' özellik listesi modelle aynı değil: ' + JSON.stringify({ n: [m.feat.length, FEAT.length], fazla: FEAT.filter((x) => !m.feat.includes(x)), eksik: m.feat.filter((x) => !FEAT.includes(x)), sira: m.feat.findIndex((x, j) => x !== FEAT[j]) }));
    let tr = DATA[tf]; if (tr.length > MAXTR) { let sd = 11; const rr = () => ((sd = (sd * 16807) % 2147483647) / 2147483647); tr = tr.filter(() => rr() < MAXTR / DATA[tf].length); }
    const ps = tr.map((d) => predict(m, d.x)).sort((a, b) => b - a); const q = (p) => ps[Math.floor(ps.length * p)];
    console.log(`${tf}: ${tr.length} örnek · eski %1 ${m.th[1]} %5 ${m.th[5]} · yeniden hesap %1 ${q(0.01).toFixed(4)} %5 ${q(0.05).toFixed(4)} · %10 ${q(0.1).toFixed(4)} · %20 ${q(0.2).toFixed(4)}`);
    m.th[10] = +q(0.1).toPrecision(8); m.th[20] = +q(0.2).toPrecision(8);
  }
  fs.writeFileSync(new URL('../src/avci-model.json', import.meta.url), JSON.stringify(M));
  console.log('eşikler yazıldı'); process.exit(0);
}
// ---- canlı model: EXPORT=1 → tüm veriyle eğit, src/avci-model.json'a yaz (kademe eşikleri eğitim tahminlerinin yüzdelikleri) ----
if (process.env.EXPORT === '1') {
  const out = { olusturma: new Date().toISOString(), drop: DROP, tf: {} };
  for (const tf of TFS) {
    let tr = DATA[tf]; if (tr.length > MAXTR) { let sd = 11; const rr = () => ((sd = (sd * 16807) % 2147483647) / 2147483647); tr = tr.filter(() => rr() < MAXTR / DATA[tf].length); }
    const m = fitGBM(tr.map((d) => d.x), tr.map((d) => (d.r > 0 ? 1 : 0)));
    const ps = tr.map((d) => m.predict(d.x)).sort((a, b) => b - a); const q = (p) => ps[Math.floor(ps.length * p)];
    out.tf[tf] = { feat: FEAT, p0: m.p0, trees: m.trees, th: { 1: q(0.01), 2: q(0.02), 5: q(0.05), 10: q(0.1), 20: q(0.2) }, ornek: tr.length };
    console.log(`${tf}: ${tr.length} örnek · eşikler %1 ${q(0.01).toFixed(3)} · %2 ${q(0.02).toFixed(3)} · %5 ${q(0.05).toFixed(3)} · %10 ${q(0.1).toFixed(3)}`);
  }
  fs.writeFileSync(new URL('../src/avci-model.json', import.meta.url), JSON.stringify(out, (k, v) => (k === 'gain' ? undefined : typeof v === 'number' ? +v.toPrecision(8) : v)));
  console.log('model yazıldı: src/avci-model.json'); process.exit(0);
}
// ---- ilerleyen sınav ----
// ---- SSLMODEL=1 (kullanıcı 05.12: "SSL'in en iyi buy/sell sinyallerini bulsunlar"): sadece SSL Buy/Sell sinyalleri üzerinde eğitilen SSL avcısı ----
// Etiket: canlıdaki gerçek plan (destek/direnç stop + TP1-3) ile işlem kârda mı. İlerleyen sınav + EXPORT_SSL=1 ile src/avci-ssl-model.json
if (process.env.SSLMODEL) {
  const av = (a, f) => (a.length ? a.reduce((t, x) => t + f(x), 0) / a.length : NaN);
  const out = { olusturma: new Date().toISOString(), drop: DROP, tf: {} };
  for (const tf of TFS) {
    const rows = DATA[tf].filter((d) => d.ssl).sort((a, b) => a.t - b.t);
    const bySym = new Map(); for (const d of rows) { if (!bySym.has(d.s)) bySym.set(d.s, []); bySym.get(d.s).push(d); }
    for (const [sy, arr] of bySym) { const D = await load(sy); const ind = D[tf]; const k = ind.k; const ix = new Map(k.t.map((t, j) => [t, j]));
      for (const d of arr) { const i = ix.get(d.t); if (i == null) continue; const E = k.c[i], a = ind.atr[i]; const pl = srPlan(D, tf, d.t, d.dir, E, a); if (pl.sl == null) continue;
        const dist = Math.abs(E - pl.sl); const end = Math.min(k.c.length, i + 1 + HOLD[tf]); if (end - i - 1 < HOLD[tf]) continue; let stop = pl.sl, hit = 0, r = 0, done = false;
        for (let j = i + 1; j < end && !done; j++) {
          if (d.dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
          while (hit < 3) { const tp = pl.tps[hit]; if (d.dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += (Math.abs(tp - E) / dist) / 3; stop = E; } else break; }
          if (hit === 3) done = true;
        }
        if (!done) r += ((k.c[end - 1] - E) * d.dir / dist) * (3 - hit) / 3;
        const sp = (dist / E) * 100; d.sr = { r: r - 0.1 / sp, pct: (r - 0.1 / sp) * sp }; } }
    const all = rows.filter((d) => d.sr); console.log(`
=== SSL avcısı ${tf}: ${all.length} SSL sinyali (tüm geçmiş) · kazanan %${(100 * av(all, (d) => +(d.sr.r > 0))).toFixed(0)} · ort R ${av(all, (d) => d.sr.r).toFixed(3)} ===`);
    const first = all[0].t, last = all[all.length - 1].t; const gap = HOLD[tf] * MS[tf]; const W = WIN[tf] * 864e5;
    let start = first + (last - first) * 0.4; const tests = []; const wins = []; const Q = [50, 30, 20, 10, 5];
    while (start < last) {
      const tr = all.filter((d) => d.t < start - gap); const te = all.filter((d) => d.t >= start && d.t < start + W);
      if (te.length && tr.length > 3000) {
        const m = fitGBM(tr.map((d) => d.x), tr.map((d) => (d.sr.r > 0 ? 1 : 0)), { minLeaf: 150 });
        const ps = tr.map((d) => m.predict(d.x)).sort((a, b) => b - a); const th = Object.fromEntries(Q.map((q) => [q, ps[Math.floor((ps.length * q) / 100)]]));
        for (const d of te) { d.sp_ = m.predict(d.x); d.sq = Q.slice().reverse().find((q) => d.sp_ >= th[q]) ?? 100; tests.push(d); } wins.push(te);
      }
      start += W;
    }
    const days = (tests[tests.length - 1].t - tests[0].t) / 864e5;
    const L = (nm, c) => { const a = tests.filter(c); const per = wins.map((w) => av(w.filter(c), (d) => d.sr.r));
      console.log(`${nm.padEnd(30)} sinyal ${String(a.length).padStart(6)} (günde ${(a.length / days).toFixed(0).padStart(4)}) · kazanan %${(100 * av(a, (d) => +(d.sr.r > 0))).toFixed(0)} · ort R ${av(a, (d) => d.sr.r).toFixed(3).padStart(6)} · ort % ${av(a, (d) => d.sr.pct).toFixed(2).padStart(6)} · dönem ${per.map((x) => x.toFixed(2)).join(' ')} → kârlı ${per.filter((x) => x > 0).length}/${per.length}`); };
    console.log(`ilerleyen sınav: ${wins.length} dönem, ${days.toFixed(0)} gün görülmemiş veri`);
    L('  SSL hepsi', () => true); for (const q of Q) L(`  SSL avcısı en iyi %${q}`, (d) => d.sq <= q);
    if (process.env.EXPORT_SSL) { const m = fitGBM(all.map((d) => d.x), all.map((d) => (d.sr.r > 0 ? 1 : 0)), { minLeaf: 150 });
      const ps = all.map((d) => m.predict(d.x)).sort((a, b) => b - a); out.tf[tf] = { feat: FEAT, p0: m.p0, trees: m.trees, th: Object.fromEntries(Q.map((q) => [q, ps[Math.floor((ps.length * q) / 100)]])), ornek: all.length }; }
  }
  if (process.env.EXPORT_SSL) { fs.writeFileSync(new URL('../src/avci-ssl-model.json', import.meta.url), JSON.stringify(out, (k, v) => (k === 'gain' ? undefined : typeof v === 'number' ? +v.toPrecision(8) : v))); console.log('SSL avcısı yazıldı: src/avci-ssl-model.json'); }
  process.exit(0);
}
const avg = (a, f) => (a.length ? a.reduce((t, x) => t + f(x), 0) / a.length : NaN);
function pick(a, cond, tf) { const last = new Map(); const out = []; for (const d of [...a].sort((x, y) => x.t - y.t)) { if (!cond(d)) continue; const key = d.s + d.dir; const p = last.get(key); if (p != null && d.t - p < COOL[tf] * MS[tf]) continue; last.set(key, d.t); out.push(d); } return out; }
if (SON30) { const lim = Date.now() - 30 * 864e5; for (const tf of TFS) DATA[tf] = DATA[tf].filter((d) => d.t >= lim); console.log(`SON30 modu (vadeli verisi olan son 30 gün) · ek gruplar ${EK ? 'AÇIK' : 'KAPALI'}`); }
const out = {};
for (const tf of TFS) {
  const all = DATA[tf].sort((a, b) => a.t - b.t); if (all.length < (SON30 ? 1000 : 3000)) { console.log(tf, 'az veri', all.length); continue; }
  const first = all[0].t, last = all[all.length - 1].t; const gap = HOLD[tf] * MS[tf]; const W = WIN[tf] * 864e5;
  let start = first + (last - first) * (SON30 ? 0.45 : 0.4); const tests = []; const wins = [];
  const imp = new Float64Array(FEAT.length);
  while (start < last) {
    const tr = all.filter((d) => d.t < start - gap); const te = all.filter((d) => d.t >= start && d.t < start + W);
    if (te.length && tr.length > 2000) {
      let trs = tr; if (tr.length > MAXTR) { let sd = 11; const rr = () => ((sd = (sd * 16807) % 2147483647) / 2147483647); trs = tr.filter(() => rr() < MAXTR / tr.length); }
      const model = fitGBM(trs.map((d) => d.x), trs.map((d) => (d.r > 0 ? 1 : 0)));
      model.imp.forEach((v, j) => (imp[j] += v));
      const ps = trs.map((d) => model.predict(d.x)).sort((a, b) => b - a);
      const th = { 20: ps[Math.floor(ps.length * 0.2)], 10: ps[Math.floor(ps.length * 0.1)], 5: ps[Math.floor(ps.length * 0.05)], 2: ps[Math.floor(ps.length * 0.02)], 1: ps[Math.floor(ps.length * 0.01)] };
      for (const d of te) { d.p = model.predict(d.x); d.q = d.p >= th[1] ? 1 : d.p >= th[2] ? 2 : d.p >= th[5] ? 5 : d.p >= th[10] ? 10 : d.p >= th[20] ? 20 : 100; tests.push(d); }
      wins.push({ from: start, te });
    }
    start += W;
  }
  const days = (tests[tests.length - 1].t - tests[0].t) / 864e5;
  console.log(`\n=== ${tf} · ${all.length} aday · ilerleyen sınav: ${wins.length} pencere × ${WIN[tf]} gün = ${days.toFixed(0)} gün görülmemiş veri (${new Date(tests[0].t).toISOString().slice(0, 10)} → ${new Date(tests[tests.length - 1].t).toISOString().slice(0, 10)}) ===`);
  const line = (nm, a) => console.log(`${nm.padEnd(30)} sinyal ${String(a.length).padStart(6)} (günde ${(a.length / days).toFixed(0).padStart(4)}) · ort R ${avg(a, (d) => d.r).toFixed(3).padStart(6)} · TP1 %${(100 * avg(a, (d) => +d.win)).toFixed(0)}`);
  line('Her mum (filtresiz)', tests); line('TrendFlex (kıyas)', tests.filter((d) => d.tf));
  // ---- SSLTEST=1 (kullanıcı 05.12): SSL Hybrid çok sinyal veriyor; avcı + ajanlar SSL sinyallerinin KÖTÜLERİNİ elesin.
  // Her SSL Buy/Sell = aday. Sonuç canlıdaki gerçek plan (destek/direnç stop, TP1-3) ile. Bekleme süresi yok (SSL zaten sırayla al/sat verir).
  if (process.env.SSLTEST) {
    const NA = AJANLAR.length, ST = NA + 1, TR = AJANLAR.indexOf('trend'), TKI = AJANLAR.indexOf('teknik');
    const say = (d, x) => [0, 1, 2, 3, 4].reduce((n, j) => n + (d.ag[j] === x), 0);
    const ssl = tests.filter((d) => d.ssl);
    const bySym = new Map(); for (const d of ssl) { if (!bySym.has(d.s)) bySym.set(d.s, []); bySym.get(d.s).push(d); }
    for (const [sy, arr] of bySym) { const D = await load(sy); const ind = D[tf]; const k = ind.k; const ix = new Map(k.t.map((t, j) => [t, j]));
      for (const d of arr) { const i = ix.get(d.t); if (i == null) continue; const E = k.c[i], a = ind.atr[i]; const pl = srPlan(D, tf, d.t, d.dir, E, a); if (pl.sl == null) continue;
        const dist = Math.abs(E - pl.sl); const end = Math.min(k.c.length, i + 1 + HOLD[tf]); let stop = pl.sl, hit = 0, r = 0, done = false;
        for (let j = i + 1; j < end && !done; j++) {
          if (d.dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
          while (hit < 3) { const tp = pl.tps[hit]; if (d.dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += (Math.abs(tp - E) / dist) / 3; stop = E; } else break; }
          if (hit === 3) done = true;
        }
        if (!done) r += ((k.c[end - 1] - E) * d.dir / dist) * (3 - hit) / 3;
        const sp = (dist / E) * 100; d.sr = { sp, r: r - 0.1 / sp, pct: (r - 0.1 / sp) * sp }; } }
    const ok3 = ssl.filter((d) => d.sr);
    const L = (nm, c) => { const a = ok3.filter(c); const per = wins.map((w) => avg(w.te.filter((d) => d.sr && c(d)), (d) => d.sr.r));
      console.log(`${nm.padEnd(44)} sinyal ${String(a.length).padStart(6)} (günde ${(a.length / days).toFixed(0).padStart(4)}, SSL'in %${((100 * a.length) / ok3.length).toFixed(0).padStart(3)}'i) · kazanan %${(100 * avg(a, (d) => +(d.sr.r > 0))).toFixed(0)} · ort R ${avg(a, (d) => d.sr.r).toFixed(3).padStart(6)} · ort % ${avg(a, (d) => d.sr.pct).toFixed(2).padStart(6)} · pencere ${per.map((x) => x.toFixed(2)).join(' ')} → kârlı ${per.filter((x) => x > 0).length}/${per.length}`); };
    console.log(`-- SSL TESTİ ${tf}: SSL Buy/Sell sinyalleri, avcı ve ajanlar eleyince --`);
    const A5 = (d) => !d.vo && say(d, 1) >= 3 && say(d, 1) > say(d, -1); const TK = (d) => d.ag[TKI] !== -1; const TKO = (d) => d.ag[TKI] === 1;
    L('  SSL hepsi (filtresiz)', () => true);
    for (const q of [20, 10, 5, 2]) L(`  SSL + avcı en iyi %${q}`, (d) => d.q <= q);
    L('  SSL + masa (5 ajandan ≥3 onay, vetosuz)', A5); L('  SSL + teknik red değil', TK); L('  SSL + teknik onay', TKO); L('  SSL + vetosuz', (d) => !d.vo);
    L('  SSL + masa + teknik red değil', (d) => A5(d) && TK(d)); L('  SSL + masa + teknik onay', (d) => A5(d) && TKO(d));
    L('  SSL + trend onay', (d) => d.ag[TR] === 1); L('  SSL + işlem ajanı tipi var', (d) => d.ag[ST] > 0);
    for (const q of [20, 10]) { L(`  SSL + avcı %${q} + masa`, (d) => d.q <= q && A5(d)); L(`  SSL + avcı %${q} + teknik red değil`, (d) => d.q <= q && TK(d)); L(`  SSL + avcı %${q} + masa + teknik red değil`, (d) => d.q <= q && A5(d) && TK(d)); }
    continue;
  }
  // ---- STOPTEST=1 (kullanıcı 05.12): masadaki 'stop %6'dan geniş' vetosu zaman dilimine göre ne olmalı? ----
  // Canlıdaki gerçek plan (srPlan: arkadaki destek/direncin ötesi stop, öndeki seviyelerde TP1-3) ile işlem simülasyonu.
  // Havuz = canlıdaki gibi avcının en iyi %10 (4sa %5) ∪ işlem ajanının dört tipi; masa kuralı canlıdaki gibi, stop vetosu HARİÇ.
  if (process.env.STOPTEST) {
    const HVT = { '15m': 10, '1h': 10, '4h': 5 }[tf]; const NA = AJANLAR.length, ST = NA + 1, TR = AJANLAR.indexOf('trend'), TKI = AJANLAR.indexOf('teknik');
    const say = (d, x) => [0, 1, 2, 3, 4].reduce((n, j) => n + (d.ag[j] === x), 0);
    const KUR = { '15m': (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && !d.vo && d.ag[TKI] !== -1, '1h': (d) => !d.vo && say(d, 1) >= 3 && say(d, 1) > say(d, -1) && d.ag[TKI] !== -1, '4h': (d) => d.ag[ST] === 3 }[tf];
    const aday = pick(tests, (d) => (d.q <= HVT || d.ag[ST] > 0) && KUR(d), tf);
    const bySym = new Map(); for (const d of aday) { if (!bySym.has(d.s)) bySym.set(d.s, []); bySym.get(d.s).push(d); }
    for (const [sy, arr] of bySym) { const D = await load(sy); const ind = D[tf]; const k = ind.k; const ix = new Map(k.t.map((t, j) => [t, j]));
      for (const d of arr) { const i = ix.get(d.t); if (i == null) continue; const E = k.c[i], a = ind.atr[i]; const pl = srPlan(D, tf, d.t, d.dir, E, a); if (pl.sl == null) continue;
        const dist = Math.abs(E - pl.sl); const end = Math.min(k.c.length, i + 1 + HOLD[tf]); let stop = pl.sl, hit = 0, r = 0, done = false;
        for (let j = i + 1; j < end && !done; j++) {
          if (d.dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
          while (hit < 3) { const tp = pl.tps[hit]; if (d.dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += (Math.abs(tp - E) / dist) / 3; stop = E; } else break; }
          if (hit === 3) done = true;
        }
        if (!done) r += ((k.c[end - 1] - E) * d.dir / dist) * (3 - hit) / 3;
        const sp = (dist / E) * 100; d.sr = { sp, r: r - 0.1 / sp, win: hit > 0, pct: (r - 0.1 / sp) * sp }; } }
    const ok3 = aday.filter((d) => d.sr);
    const L = (nm, a) => console.log(`${nm.padEnd(26)} sinyal ${String(a.length).padStart(5)} (günde ${(a.length / days).toFixed(1).padStart(5)}) · ort R ${avg(a, (d) => d.sr.r).toFixed(3).padStart(6)} · ort % (kaldıraçsız) ${avg(a, (d) => d.sr.pct).toFixed(2).padStart(6)} · TP1 %${(100 * avg(a, (d) => +d.sr.win)).toFixed(0)}`);
    console.log(`-- STOP TESTİ ${tf}: canlı masa kuralı (stop vetosu hariç), gerçek destek/direnç stop ve TP'leri --`);
    L('  hepsi (sınırsız)', ok3);
    for (const [lo, hi] of [[0, 3], [3, 6], [6, 8], [8, 10], [10, 15], [15, 1e9]]) L(`  stop %${lo}–${hi > 100 ? '∞' : hi}`, ok3.filter((d) => d.sr.sp > lo && d.sr.sp <= hi));
    for (const X of [6, 8, 10, 12, 15, 20]) { const c = (d) => d.sr.sp <= X; L(`  SINIR ≤%${X}`, ok3.filter(c));
      const per = wins.map((w) => avg(w.te.filter((d) => d.sr && c(d)), (d) => d.sr.r)); console.log(`     pencere: ${per.map((x) => x.toFixed(2)).join(' · ')} → kârlı ${per.filter((x) => x > 0).length}/${per.filter((x) => Number.isFinite(x)).length}`); }
    continue;
  }
  for (const q of [20, 10, 5, 2, 1]) line(`General AVCI en iyi %${q}`, pick(tests, (d) => d.q <= q, tf));
  // pencere pencere tutarlılık
  // kademe kademe (en iyi %1 / %2 / %5) her pencerede ort R ve kârlı pencere sayısı
  for (const q of [1, 2, 5]) { const per = wins.map((w) => { const a = pick(w.te, (d) => d.q <= q, tf); return { r: avg(a, (d) => d.r), n: a.length, tf: avg(w.te.filter((d) => d.tf), (d) => d.r) }; });
    console.log(`Kademe %${q} pencere pencere: ` + per.map((p, j) => `${new Date(wins[j].from).toISOString().slice(5, 10)} ${p.r.toFixed(2)} (${p.n})`).join(' · ') + ` → kârlı ${per.filter((p) => p.r > 0).length}/${per.length}, TrendFlex'i geçen ${per.filter((p) => p.r > p.tf).length}/${per.length}`); }
  // ---- ajanlar masası + setup ajanı (kullanıcı 05.12: avcı daha çok setup bulsun, masa elesin): avcının en iyi %5/%10/%20 ve tüm adaylar havuzunda ----
  for (const HV of (process.env.HAVUZ || '5,10,20,100').split(',').map(Number)) {
    const a = pick(tests, (d) => d.q <= HV, tf); const NA = AJANLAR.length, VT = NA, ST = NA + 1, TR = AJANLAR.indexOf('trend');
    console.log(`-- Havuz: avcının ${HV === 100 ? 'tüm adayları' : 'en iyi %' + HV}`);
    line('  avcı tek başına', a);
    const say = (d, x, js) => js.reduce((n, j) => n + (d.ag[j] === x), 0);
    const ESKI = [0, 1, 2, 3, 4];
    const V = [
      ['A ≥3 onay, vetosuz', (d) => !d.ag[VT] && say(d, 1, ESKI) >= 3 && say(d, 1, ESKI) > say(d, -1, ESKI)],
      ['D setup+(dip/trend)+vetosuz', (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && !d.ag[VT]],
      ['K kırılım', (d) => d.ag[ST] === 3],
      ['K2 kırılım vetosuz', (d) => d.ag[ST] === 3 && !d.ag[VT]],
      ['A∪D', (d) => (!d.ag[VT] && say(d, 1, ESKI) >= 3 && say(d, 1, ESKI) > say(d, -1, ESKI)) || (d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && !d.ag[VT])],
    ];
    for (const [ad, ok2] of V) { const per = wins.map((w) => avg(pick(w.te, (d) => d.q <= HV && ok2(d), tf), (d) => d.r));
      line(`  MASA ${ad}`, pick(tests, (d) => d.q <= HV && ok2(d), tf)); console.log(`     pencere: ${per.map((p) => p.toFixed(2)).join(' · ')} → kârlı ${per.filter((p) => p > 0).length}/${per.length}`); }
  }
  // ---- teknik ajan testi (kullanıcı 05.12): canlı havuzda tüm geçmiş ----
  { const HVT = { '15m': 10, '1h': 10, '4h': 5 }[tf]; const NA = AJANLAR.length, VT = NA, ST = NA + 1, TR = AJANLAR.indexOf('trend');
    const say = (d, x, js) => js.reduce((n, j) => n + (d.ag[j] === x), 0); const E5 = [0, 1, 2, 3, 4], E6 = [0, 1, 2, 3, 4, AJANLAR.indexOf('teknik')];
    const KUR = { '15m': (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && !d.ag[VT], '1h': (d) => !d.ag[VT] && say(d, 1, E5) >= 3 && say(d, 1, E5) > say(d, -1, E5), '4h': (d) => d.ag[ST] === 3 }[tf];
    const T = (c) => pick(tests, (d) => d.q <= HVT && c(d), tf); const per = (c) => wins.map((w) => avg(pick(w.te, (d) => d.q <= HVT && c(d), tf), (d) => d.r)).map((p) => p.toFixed(2)).join(' · ');
    console.log(`-- Teknik ajan (avcının en iyi %${HVT}'u, tüm geçmiş) --`);
    line('  avcı tek başına', T(() => true)); line('  masa (şimdiki kural)', T(KUR)); console.log('     pencere: ' + per(KUR));
    for (const e of [0.1, 0.2, 0.3, 0.5]) { line(`  teknik >${e} ONAY`, T((d) => d.tk > e)); line(`  teknik <-${e} RED`, T((d) => d.tk < -e)); line(`  masa + teknik >${e} şart`, T((d) => KUR(d) && d.tk > e)); console.log('     pencere: ' + per((d) => KUR(d) && d.tk > e)); line(`  masa + teknik red değil (>-${e})`, T((d) => KUR(d) && d.tk >= -e)); }
    // İşlem ajanı (kullanıcı 05.12): avcıyla birlikte tarar, masaya ek işlem getirir (dip/tepe dönüşü, trend içi, kırılım). Havuz = avcı ∪ işlem ajanı
    { const TK = (d) => d.tk >= -0.2; const SETUP = (d) => d.ag[ST] > 0;
      const P = (c, hv, ek) => pick(tests, (d) => (d.q <= hv || ek(d)) && c(d), tf); const PP = (c, hv, ek) => wins.map((w) => avg(pick(w.te, (d) => (d.q <= hv || ek(d)) && c(d), tf), (d) => d.r)).map((p) => p.toFixed(2)).join(' · ');
      for (const [ad, ek] of [['işlem ajanı: tüm setuplar', SETUP], ['işlem ajanı: kovalama hariç', (d) => d.ag[ST] > 0 && d.ag[ST] !== 4], ['işlem ajanı: dip/tepe', (d) => d.ag[ST] === 1], ['işlem ajanı: trend içi', (d) => d.ag[ST] === 2], ['işlem ajanı: kırılım', (d) => d.ag[ST] === 3], ['işlem ajanı: kovalama', (d) => d.ag[ST] === 4]]) {
        for (const [kad, c] of [['masa', KUR], ['masa+teknik', (d) => KUR(d) && TK(d)], ['masa+teknik (kovalama girmez)', (d) => KUR(d) && TK(d) && d.ag[ST] !== 4]]) { line(`  avcı %${HVT} ∪ ${ad} → ${kad}`, P(c, HVT, ek)); console.log('     pencere: ' + PP(c, HVT, ek)); }
      }
      line('  sadece işlem ajanı (avcısız) tüm setuplar → masa+teknik', P((d) => KUR(d) && TK(d), 0, SETUP)); console.log('     pencere: ' + PP((d) => KUR(d) && TK(d), 0, SETUP));
      line('  sadece işlem ajanı setupları, masa yok', P(() => true, 0, SETUP));
      for (const [k, ad] of [[1, 'dip/tepe'], [2, 'trend içi'], [3, 'kırılım'], [4, 'kovalama']]) line(`  sadece işlem ajanı ${ad}, masa yok`, P(() => true, 0, (d) => d.ag[ST] === k)); }
    const A6 = (n) => (d) => !d.ag[VT] && say(d, 1, E6) >= n && say(d, 1, E6) > say(d, -1, E6);
    line('  A6: 6 ajandan ≥3 onay (teknik dahil)', T(A6(3))); console.log('     pencere: ' + per(A6(3))); line('  A6: 6 ajandan ≥4 onay', T(A6(4))); console.log('     pencere: ' + per(A6(4)));
  }
  // ---- likidasyon ajanı testi (kullanıcı 05.12: "fiyat hep likidasyona gitmek ister, o ajanın iyi çalışması lazım") ----
  { const HVL = { '15m': 10, '1h': 10, '4h': 5 }[tf]; const NA = AJANLAR.length, VT = NA, ST = NA + 1, TR = AJANLAR.indexOf('trend');
    const say = (d, x) => [0, 1, 2, 3, 4].reduce((n, j) => n + (d.ag[j] === x), 0);
    const KURAL = { '15m': (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && !d.ag[VT], '1h': (d) => !d.ag[VT] && say(d, 1) >= 3 && say(d, 1) > say(d, -1), '4h': (d) => d.ag[ST] === 3 }[tf];
    const mk = (h, r) => (h - r) / (h + r + 1e-9); const m3 = (d) => mk(d.lq[0], d.lq[1]), m8 = (d) => mk(d.lq[2], d.lq[3]), g3 = (d) => mk(d.lq[4], d.lq[5]), g8 = (d) => mk(d.lq[6], d.lq[7]);
    const esik = (fn, e) => (d) => (fn(d) > e ? 1 : fn(d) < -e ? -1 : 0);
    const V = [['±%8 eşik 0.2 (şimdiki)', esik(m8, 0.2)], ['±%8 eşik 0.4', esik(m8, 0.4)], ['±%8 eşik 0.6', esik(m8, 0.6)], ['±%3 eşik 0.2', esik(m3, 0.2)], ['±%3 eşik 0.4', esik(m3, 0.4)], ['±%3 eşik 0.6', esik(m3, 0.6)],
      ['±%3 ve ±%8 aynı yönde (0.2)', (d) => { const a = esik(m3, 0.2)(d), b = esik(m8, 0.2)(d); return a === b ? a : 0; }], ['±%3 ya da ±%8 (0.4)', (d) => esik(m3, 0.4)(d) || esik(m8, 0.4)(d)],
      ['24S ±%8 eşik 0.2', esik(g8, 0.2)], ['24S ±%8 eşik 0.4', esik(g8, 0.4)], ['24S ±%8 eşik 0.6', esik(g8, 0.6)], ['24S ±%3 eşik 0.2', esik(g3, 0.2)], ['24S ±%3 eşik 0.4', esik(g3, 0.4)], ['24S ±%3 eşik 0.6', esik(g3, 0.6)],
      ['24S ±%3 ve ±%8 aynı yönde (0.2)', (d) => { const a = esik(g3, 0.2)(d), b = esik(g8, 0.2)(d); return a === b ? a : 0; }], ['24S ve 7G ±%8 aynı yönde (0.2)', (d) => { const a = esik(g8, 0.2)(d), b = esik(m8, 0.2)(d); return a === b ? a : 0; }]];
    const H = (c) => pick(tests, (d) => d.q <= HVL && d.lq && c(d), tf);
    console.log(`-- Likidasyon ajanı (avcının en iyi %${HVL}'u, likidasyon verisi olan son ~30 gün; 7G = son 7 günün pozisyonları, 24S = son 24 saatin) --`);
    line('  avcı tek başına', H(() => true)); line('  masa (şimdiki kural)', H(KURAL));
    for (const [ad, oy] of V) { line(`  ${ad} ONAY`, H((d) => oy(d) === 1)); line(`  ${ad} RED`, H((d) => oy(d) === -1)); line(`  ${ad} masa+likidasyon vetosu`, H((d) => KURAL(d) && oy(d) !== -1)); line(`  ${ad} masa+likidasyon onayı şart`, H((d) => KURAL(d) && oy(d) === 1)); }
    // Üç durumlu ajan (kullanıcı 05.12): giriş likidasyon bölgesinde (ters taraftaki yığın süpürüldü) / hedefte likidasyon (mıknatıs) / ikisi; yoksa ve mıknatıs tersse red
    for (const [sk, sf, sm] of [[4, 0.3, 0.002], [4, 0.5, 0.002], [8, 0.3, 0.002], [8, 0.5, 0.002], [8, 0.5, 0.005], [4, 0.3, 0]]) {
      const giris = (d) => d.lq[sk === 4 ? 8 : 10] >= sf && d.lq[sk === 4 ? 9 : 11] > sm;
      for (const me of [0.2, 0.4]) {
        const hedef = (d) => m8(d) > me;
        const oy = (d) => (giris(d) || hedef(d) ? 1 : m8(d) < -me ? -1 : 0);
        const ad = `3D süpürme ${sk}s ≥%${sf * 100} (>${sm}) · mıknatıs ${me}`;
        line(`  ${ad} SADECE GİRİŞ`, H((d) => giris(d) && !hedef(d))); line(`  ${ad} SADECE HEDEF`, H((d) => hedef(d) && !giris(d))); line(`  ${ad} İKİSİ`, H((d) => giris(d) && hedef(d)));
        line(`  ${ad} ONAY`, H((d) => oy(d) === 1)); line(`  ${ad} RED`, H((d) => oy(d) === -1)); line(`  ${ad} masa+onay şart`, H((d) => KURAL(d) && oy(d) === 1));
      }
    }
  }
  // kademeli sinyal: %1 ÇOK GÜÇLÜ, %1-2 GÜÇLÜ, %2-5 NORMAL (aynı coin/yönde bekleme süresi tüm kademelerde ortak)
  { const a = pick(tests, (d) => d.q <= 5, tf); for (const [ad, lo, hi] of [['ÇOK GÜÇLÜ (%1)', 0, 1], ['GÜÇLÜ (%1-2)', 1, 2], ['NORMAL (%2-5)', 2, 5]]) line(`  ${ad}`, a.filter((d) => d.q > lo && d.q <= hi)); }
  const top = [...imp].map((v, j) => [FEAT[j], v]).sort((a, b) => b[1] - a[1]).slice(0, 12); const tot = top.reduce((a, b) => a + b[1], 0);
  console.log('En önemli özellikler: ' + top.map(([nm, v]) => `${nm} %${((100 * v) / tot).toFixed(0)}`).join(', '));
  out[tf] = { n: all.length };
}
console.log(`\nToplam süre ${((Date.now() - t0) / 60e3).toFixed(1)} dk`);
