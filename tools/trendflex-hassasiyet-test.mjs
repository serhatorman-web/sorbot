// TrendFlex hassasiyet 4 (şu anki) ile 3'ü karşılaştır (kullanıcı 04.12). İşlem yönetimi trendflex-test.mjs ile aynı.
// Kullanım: node tools/trendflex-hassasiyet-test.mjs [tf=1h] [bars=1500]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute } from '../src/analyze.js';
import { trendflex } from '../src/trendflex.js';

const tf = process.argv[2] || '1h'; const bars = Number(process.argv[3] || 1500);
const HOLD = { '5m': 288, '15m': 96, '1h': 72, '4h': 42 }[tf];
const SENS = [4, 3];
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
const R = Object.fromEntries(SENS.map((s) => [s, []])); let span = [Infinity, 0];
await B.pool(syms, 2, async (s) => {
  try {
    await new Promise((r) => setTimeout(r, 300));
    const k = await B.klines(s, tf, bars); if (k.c.length < 400) return;
    const ind = compute(k); span = [Math.min(span[0], k.t[220]), Math.max(span[1], k.t[k.t.length - 1])];
    for (const sv of SENS) { const T = trendflex(k, sv); for (let i = 220; i < k.c.length - 2; i++) if (T.signal[i]) R[sv].push({ s, t: k.t[i], ...trade(k, ind, i, T.signal[i]) }); }
  } catch (e) { console.log(s, e.message); }
});
const days = (span[1] - span[0]) / 864e5;
const avg = (r, f) => (r.length ? r.reduce((t, x) => t + f(x), 0) / r.length : NaN);
const med = (r) => { const a = r.map((x) => x.best).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; };
const halves = (r) => { const a = [...r].sort((x, y) => x.t - y.t); const m = a.length >> 1; return [a.slice(0, m), a.slice(m)]; };
console.log(`\n=== ${tf} · ${syms.length} sembol · ${days.toFixed(0)} gün ===`);
for (const sv of SENS) {
  const r = R[sv]; const [o, n] = halves(r);
  console.log(`TrendFlex hassasiyet ${sv} · sinyal ${String(r.length).padStart(5)} (günde toplam ${(r.length / days).toFixed(0)}) · ort R ${avg(r, (x) => x.r).toFixed(3).padStart(6)} · TP1 %${(100 * avg(r, (x) => +x.win)).toFixed(0)} · medyan en iyi hareket %${(100 * med(r)).toFixed(2)} · eski yarı R ${avg(o, (x) => x.r).toFixed(3)} / yeni yarı R ${avg(n, (x) => x.r).toFixed(3)}`);
}
