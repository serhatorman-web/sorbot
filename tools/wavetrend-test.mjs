// WaveTrend kesişimini (yeşil/kırmızı yuvarlak) 2. ana sinyal adayı olarak test et; TrendFlex ile aynı işlem yönetimi (trendflex-test.mjs).
// Varyantlar: her kesişim · aşırı bölgede kesişim (AL wt1<-53 / SAT wt1>53) · derin bölge (±60).
// "Erken": her TrendFlex sinyalinden önceki 20 mum içinde aynı yönde WT kesişimi var mı, kaç mum önce.
// Kullanım: node tools/wavetrend-test.mjs [tf=1h] [bars=1500]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, confluenceAt } from '../src/analyze.js';
import { trendflex } from '../src/trendflex.js';
import { apex } from '../src/apex.js';
import { bxtrender } from '../src/bxtrender.js';

const tf = process.argv[2] || '1h'; const bars = Number(process.argv[3] || 1500);
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf];
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
function trade(k, ind, i, dir) {
  const a = ind.atr[i]; const entry = k.c[i];
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
  const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
  let stop = entry - dir * dist, hit = 0, r = 0, done = false; const end = Math.min(k.c.length, i + 1 + HOLD);
  for (let j = i + 1; j < end && !done; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
    while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += 1 / 3 * hit; stop = entry; } else break; }
    if (hit === 3) done = true;
  }
  if (!done) { const lc = k.c[end - 1]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
  let best = 0; for (let j = i + 1; j < end; j++) best = Math.max(best, dir === 1 ? (k.h[j] - entry) / entry : (entry - k.l[j]) / entry);
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0, best };
}
const R = { all: [], z53: [], z60: [], core: [], up: [], apex: [], bx: [], bxz: [], tf: [] }; const early = [], earlyA = [], earlyB = []; let span = [Infinity, 0];
await B.pool(syms, 2, async (s) => {
  try {
    await new Promise((r) => setTimeout(r, 250));
    const k = await B.klines(s, tf, bars); if (k.c.length < 400) return;
    const ind = compute(k); const T = trendflex(k); const A = apex(k); const X = bxtrender(k); const bsg = new Array(k.c.length).fill(0); const asg = new Array(k.c.length).fill(0); const { wt1, wt2 } = ind.wt;
    span = [Math.min(span[0], k.t[220]), Math.max(span[1], k.t[k.t.length - 1])];
    const cross = new Array(k.c.length).fill(0);
    for (let i = 220; i < k.c.length - 2; i++) {
      const d = wt1[i] > wt2[i] && wt1[i - 1] <= wt2[i - 1] ? 1 : wt1[i] < wt2[i] && wt1[i - 1] >= wt2[i - 1] ? -1 : 0;
      cross[i] = d;
      if (d) {
        const x = { s, t: k.t[i], ...trade(k, ind, i, d) };
        R.all.push(x);
        if (-d * wt1[i] >= 53) R.z53.push(x);
        if (-d * wt1[i] >= 60) R.z60.push(x);
        if (confluenceAt(ind, i, d, 0)?.core) R.core.push(x);
        if (-d * wt1[i] >= 53 && T.dir[i] === d) R.up.push(x);
      }
      if (A.signal[i]) { asg[i] = A.signal[i]; R.apex.push({ s, t: k.t[i], ...trade(k, ind, i, A.signal[i]) }); }
      if (X.signal[i]) { bsg[i] = X.signal[i]; const x = { s, t: k.t[i], ...trade(k, ind, i, X.signal[i]) }; R.bx.push(x); if (X.signal[i] * X.ma[i] < 0) R.bxz.push(x); }
      if (T.signal[i]) {
        R.tf.push({ s, t: k.t[i], ...trade(k, ind, i, T.signal[i]) });
        let ago = null; for (let j = i; j >= i - 20; j--) if (cross[j] === T.signal[i]) { ago = i - j; break; }
        early.push(ago);
        let agoA = null; for (let j = i; j >= i - 20; j--) if (asg[j] === T.signal[i]) { agoA = j === i ? 0 : i - j; break; }
        earlyA.push(agoA);
        let agoB = null; for (let j = i; j >= i - 20; j--) if (bsg[j] === T.signal[i]) { agoB = i - j; break; }
        earlyB.push(agoB);
      }
    }
  } catch (e) { console.log(s, e.message); }
});
const days = (span[1] - span[0]) / 864e5;
const avg = (r, f) => (r.length ? r.reduce((t, x) => t + f(x), 0) / r.length : NaN);
const med = (r) => { const a = r.map((x) => x.best).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; };
console.log(`\n=== ${tf} · ${syms.length} sembol · ${days.toFixed(0)} gün ===`);
for (const [nm, r] of [['WT her kesişim      ', R.all], ['WT aşırı bölge ±53  ', R.z53], ['WT derin bölge ±60  ', R.z60], ['WT + 4/4 çekirdek   ', R.core], ['WT ±53 + TF yönünde ', R.up], ['MyTeci Apex          ', R.apex], ['B-Xtrender nokta     ', R.bx], ['B-X nokta (0 ters tarafı)', R.bxz], ['TrendFlex (karşılaş.)', R.tf]]) {
  console.log(`${nm} sinyal ${String(r.length).padStart(6)} (sembol başı günde ${(r.length / syms.length / days).toFixed(2)}) · ort R ${avg(r, (x) => x.r).toFixed(3).padStart(6)} · TP1 %${(100 * avg(r, (x) => +x.win)).toFixed(0)} · medyan en iyi hareket %${(100 * med(r)).toFixed(2)}`);
}
const got = early.filter((x) => x != null).sort((a, b) => a - b);
console.log(`TrendFlex öncesi aynı yönde WT kesişimi (20 mum içinde): %${(100 * got.length / early.length).toFixed(0)} · medyan ${got[got.length >> 1]} mum önce`);
const gA = earlyA.filter((x) => x != null).sort((a, b) => a - b);
console.log(`TrendFlex öncesi aynı yönde Apex sinyali (20 mum içinde): %${(100 * gA.length / earlyA.length).toFixed(0)} · medyan ${gA[gA.length >> 1]} mum önce`);
const gB = earlyB.filter((x) => x != null).sort((a, b) => a - b);
console.log(`TrendFlex öncesi aynı yönde B-Xtrender noktası (20 mum içinde): %${(100 * gB.length / earlyB.length).toFixed(0)} · medyan ${gB[gB.length >> 1]} mum önce`);
