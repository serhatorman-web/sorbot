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
import { avciFeatures, ajanMasasi, AJANLAR, SETUP_KOD, vector, liqMap, last, ret, triggers, SYS, BARS24, UP, MS } from '../src/avci.js';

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
let SON_AJAN = null; // son features çağrısının ajan oyları (DROP'tan önce, tüm özelliklerle)
function features(tf, D, i, dir, trg, stopPct = 0) {
  const f = avciFeatures(CTX, tf, D, i, dir, trg);
  { const m = ajanMasasi(f, stopPct); SON_AJAN = Int8Array.from([...AJANLAR.map((k) => m.o[k]), m.veto.length ? 1 : 0, m.setup.tip ? SETUP_KOD[m.setup.tip] : m.setup.kovalama ? -1 : 0]); }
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
        if (STEP[tf] > 1 && i % STEP[tf] && !SYS.some((sy) => trg[sy][i])) continue; // her mum değil, 15dk'da yarısı (tetik mumları hep dahil)
        const res = trade(ind.k, ind, i, dir, HOLD[tf]); if (!res) continue;
        DATA[tf].push({ s, dir, t: ind.k.t[i], x: features(tf, D, i, dir, trg, res.stopPct), ag: SON_AJAN, r: res.r, win: res.win, tf: trg.tf[i] === dir });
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

// ---- canlı model: EXPORT=1 → tüm veriyle eğit, src/avci-model.json'a yaz (kademe eşikleri eğitim tahminlerinin yüzdelikleri) ----
if (process.env.EXPORT === '1') {
  const out = { olusturma: new Date().toISOString(), drop: DROP, tf: {} };
  for (const tf of TFS) {
    let tr = DATA[tf]; if (tr.length > MAXTR) { let sd = 11; const rr = () => ((sd = (sd * 16807) % 2147483647) / 2147483647); tr = tr.filter(() => rr() < MAXTR / DATA[tf].length); }
    const m = fitGBM(tr.map((d) => d.x), tr.map((d) => (d.r > 0 ? 1 : 0)));
    const ps = tr.map((d) => m.predict(d.x)).sort((a, b) => b - a); const q = (p) => ps[Math.floor(ps.length * p)];
    out.tf[tf] = { feat: FEAT, p0: m.p0, trees: m.trees, th: { 1: q(0.01), 2: q(0.02), 5: q(0.05) }, ornek: tr.length };
    console.log(`${tf}: ${tr.length} örnek · eşikler %1 ${q(0.01).toFixed(3)} · %2 ${q(0.02).toFixed(3)} · %5 ${q(0.05).toFixed(3)}`);
  }
  fs.writeFileSync(new URL('../src/avci-model.json', import.meta.url), JSON.stringify(out, (k, v) => (k === 'gain' ? undefined : typeof v === 'number' ? +v.toPrecision(8) : v)));
  console.log('model yazıldı: src/avci-model.json'); process.exit(0);
}
// ---- ilerleyen sınav ----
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
  line('Her mum (filtresiz)', tests); line('TrendFlex (hass.3, kıyas)', tests.filter((d) => d.tf));
  for (const q of [20, 10, 5, 2, 1]) line(`General AVCI en iyi %${q}`, pick(tests, (d) => d.q <= q, tf));
  // pencere pencere tutarlılık
  // kademe kademe (en iyi %1 / %2 / %5) her pencerede ort R ve kârlı pencere sayısı
  for (const q of [1, 2, 5]) { const per = wins.map((w) => { const a = pick(w.te, (d) => d.q <= q, tf); return { r: avg(a, (d) => d.r), n: a.length, tf: avg(w.te.filter((d) => d.tf), (d) => d.r) }; });
    console.log(`Kademe %${q} pencere pencere: ` + per.map((p, j) => `${new Date(wins[j].from).toISOString().slice(5, 10)} ${p.r.toFixed(2)} (${p.n})`).join(' · ') + ` → kârlı ${per.filter((p) => p.r > 0).length}/${per.length}, TrendFlex'i geçen ${per.filter((p) => p.r > p.tf).length}/${per.length}`); }
  // ---- ajanlar masası + setup ajanı: avcının %5 seçimi üzerinde ----
  { const a = pick(tests, (d) => d.q <= 5, tf); const NA = AJANLAR.length, VT = NA, ST = NA + 1, TR = AJANLAR.indexOf('trend');
    console.log('Ajanlar (avcı %5 seçimi üzerinde; ajan onaylayınca / reddedince / çekimser ort R):');
    AJANLAR.forEach((ad, j) => { const on = a.filter((d) => d.ag[j] === 1), re = a.filter((d) => d.ag[j] === -1), ce = a.filter((d) => d.ag[j] === 0);
      console.log(`  ${ad.padEnd(11)} onay ${avg(on, (d) => d.r).toFixed(3)} (${on.length}) · red ${avg(re, (d) => d.r).toFixed(3)} (${re.length}) · çekimser ${avg(ce, (d) => d.r).toFixed(3)} (${ce.length})`); });
    for (const [ad, k] of [['dip/tepe dönüşü', 1], ['trend içi geri çekilme', 2], ['kırılım', 3], ['kovalama (geç kalınmış)', -1], ['setup yok', 0]]) line(`  SETUP ${ad}`, a.filter((d) => d.ag[ST] === k));
    const vt = a.filter((d) => d.ag[VT]); console.log(`  risk vetosu  vetolanan ${avg(vt, (d) => d.r).toFixed(3)} (${vt.length}) · geçen ${avg(a.filter((d) => !d.ag[VT]), (d) => d.r).toFixed(3)}`);
    const say = (d, x, js) => js.reduce((n, j) => n + (d.ag[j] === x), 0);
    const ESKI = [0, 1, 2, 3, 4], DIGER = [1, 2, 3, 4];
    const V = [
      ['A eski masa ≥3 onay, vetosuz', (d) => !d.ag[VT] && say(d, 1, ESKI) >= 3 && say(d, 1, ESKI) > say(d, -1, ESKI)],
      ['B setup var', (d) => d.ag[ST] > 0],
      ['C setup var + (dip ya da trend onay)', (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1)],
      ['D C + vetosuz', (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && !d.ag[VT]],
      ['E C + diğer ajanlar onay ≥ red', (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && say(d, 1, DIGER) >= say(d, -1, DIGER)],
      ['F E + vetosuz', (d) => d.ag[ST] > 0 && (d.ag[ST] === 1 || d.ag[TR] === 1) && say(d, 1, DIGER) >= say(d, -1, DIGER) && !d.ag[VT]],
    ];
    for (const [ad, ok2] of V) { line(`  MASA ${ad}`, a.filter(ok2));
      const per = wins.map((w) => avg(pick(w.te, (d) => d.q <= 5, tf).filter(ok2), (d) => d.r));
      console.log(`     pencere: ${per.map((p) => p.toFixed(2)).join(' · ')} → kârlı ${per.filter((p) => p > 0).length}/${per.length}`); } }
  // kademeli sinyal: %1 ÇOK GÜÇLÜ, %1-2 GÜÇLÜ, %2-5 NORMAL (aynı coin/yönde bekleme süresi tüm kademelerde ortak)
  { const a = pick(tests, (d) => d.q <= 5, tf); for (const [ad, lo, hi] of [['ÇOK GÜÇLÜ (%1)', 0, 1], ['GÜÇLÜ (%1-2)', 1, 2], ['NORMAL (%2-5)', 2, 5]]) line(`  ${ad}`, a.filter((d) => d.q > lo && d.q <= hi)); }
  const top = [...imp].map((v, j) => [FEAT[j], v]).sort((a, b) => b[1] - a[1]).slice(0, 12); const tot = top.reduce((a, b) => a + b[1], 0);
  console.log('En önemli özellikler: ' + top.map(([nm, v]) => `${nm} %${((100 * v) / tot).toFixed(0)}`).join(', '));
  out[tf] = { n: all.length };
}
console.log(`\nToplam süre ${((Date.now() - t0) / 60e3).toFixed(1)} dk`);
