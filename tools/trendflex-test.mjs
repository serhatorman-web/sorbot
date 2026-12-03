// TrendFlex_Algo ve MyTeciApex BUY/SELL'i ana sinyal olarak test et; Supertrend (10,3) ve SSL Hybrid ile aynı işlem yönetimiyle karşılaştır.
// İşlem: giriş kapanış, stop son 10 mumun dibi/tepesi ± 0.2 ATR (slAtrMin–slAtrMax ATR arası), TP1/2/3 = 1R/2R/3R (her TP 1/3),
// TP1'den sonra stop girişe; süre dolunca kalan kapanıştan çıkar; işlem başı %0.1 maliyet. ssl-test.mjs ile aynı.
// Kullanım: node tools/trendflex-test.mjs [tf=1h] [bars=1500]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute } from '../src/analyze.js';
import { ssl } from '../src/ssl.js';
import { trendflex } from '../src/trendflex.js';
import { apex } from '../src/apex.js';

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
  // en iyi hareket (%): sonraki HOLD mum içinde sinyal yönünde ulaşılan en uç fiyat
  let best = 0; for (let j = i + 1; j < end; j++) best = Math.max(best, dir === 1 ? (k.h[j] - entry) / entry : (entry - k.l[j]) / entry);
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0, best };
}
const R = { tf: [], apex: [], st: [], ssl: [] }; let span = [Infinity, 0];
await B.pool(syms, 2, async (s) => {
  try {
    await new Promise((r) => setTimeout(r, 250));
    const k = await B.klines(s, tf, bars); if (k.c.length < 400) return;
    const ind = compute(k); const S = ssl(k); const T = trendflex(k); const A = apex(k);
    span = [Math.min(span[0], k.t[220]), Math.max(span[1], k.t[k.t.length - 1])];
    for (let i = 220; i < k.c.length - 2; i++) {
      if (A.signal[i]) R.apex.push({ s, t: k.t[i], ...trade(k, ind, i, A.signal[i]) });
      if (T.signal[i]) R.tf.push({ s, t: k.t[i], ...trade(k, ind, i, T.signal[i]) });
      if (S.signal[i]) R.ssl.push({ s, t: k.t[i], ...trade(k, ind, i, S.signal[i]) });
      const sd = ind.st.dir[i]; if (sd && ind.st.dir[i - 1] && sd !== ind.st.dir[i - 1]) R.st.push({ s, t: k.t[i], ...trade(k, ind, i, sd) });
    }
  } catch (e) { console.log(s, e.message); }
});
const days = (span[1] - span[0]) / 864e5;
const avg = (r, f) => (r.length ? r.reduce((t, x) => t + f(x), 0) / r.length : NaN);
const med = (r) => { const a = r.map((x) => x.best).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; };
const halves = (r) => { const a = [...r].sort((x, y) => x.t - y.t); const m = a.length >> 1; return [a.slice(0, m), a.slice(m)]; };
console.log(`\n=== ${tf} · ${syms.length} sembol · ${days.toFixed(0)} gün ===`);
for (const [nm, r] of [['MyTeciApex Buy/Sell', R.apex], ['TrendFlex BUY/SELL ', R.tf], ['Supertrend (10,3)  ', R.st], ['SSL Hybrid         ', R.ssl]]) {
  const [o, n] = halves(r);
  console.log(`${nm} sinyal ${String(r.length).padStart(6)} (sembol başı günde ${(r.length / syms.length / days).toFixed(2)}) · ort R ${avg(r, (x) => x.r).toFixed(3).padStart(6)} · TP1 %${(100 * avg(r, (x) => +x.win)).toFixed(0)} · medyan en iyi hareket %${(100 * med(r)).toFixed(2)} · eski yarı R ${avg(o, (x) => x.r).toFixed(3)} / yeni yarı R ${avg(n, (x) => x.r).toFixed(3)}`);
}
fs.mkdirSync(new URL('../../veri/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL(`../../veri/trendflex-${tf}.json`, import.meta.url), JSON.stringify(R));
