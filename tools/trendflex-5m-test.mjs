// TrendFlex'i 5dk mumlarda test et (kullanıcı 04.12). Binance 1500 mum sınırı için sayfalı çekim (varsayılan 3 sayfa ≈ 15 gün).
// İşlem yönetimi trendflex-test.mjs ile aynı (TP 1/2/3R, stop son 10 mum dibi/tepesi, %0.1 maliyet); en fazla 288 mum (24 saat) pozisyonda.
// Karşılaştırma: aynı dönemde 15dk TrendFlex, 5dk MyTeci Apex ve 5dk Supertrend.
// Kullanım: node tools/trendflex-5m-test.mjs [sayfa=3]
import fs from 'node:fs';
import { config } from '../src/config.js';
import { compute } from '../src/analyze.js';
import { trendflex } from '../src/trendflex.js';
import { apex } from '../src/apex.js';

const PAGES = Number(process.argv[2] || 3);
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function kl(symbol, interval, pages) {
  let rows = []; let end = Date.now();
  for (let p = 0; p < pages; p++) {
    const u = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=1500&endTime=${end}`;
    const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const a = await r.json(); if (!a.length) break;
    rows = a.concat(rows); end = a[0][0] - 1; await sleep(400);
    if (a.length < 1500) break;
  }
  rows = rows.filter((x) => x[6] < Date.now()); // sadece kapanmış mumlar
  const k = { t: [], o: [], h: [], l: [], c: [], v: [], qv: [], tbv: [] };
  for (const x of rows) { k.t.push(x[0]); k.o.push(+x[1]); k.h.push(+x[2]); k.l.push(+x[3]); k.c.push(+x[4]); k.v.push(+x[5]); k.qv.push(+x[7]); k.tbv.push(+x[9]); }
  k.livePrice = k.c[k.c.length - 1];
  return k;
}
function trade(k, ind, i, dir, HOLD) {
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
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0, best, stopPct: (dist / entry) * 100 };
}
const R = { tf5: [], tf5s3: [], ax5: [], st5: [], tf15: [], tf15s3: [] }; let span = [Infinity, 0]; let n = 0;
for (let b = 0; b < syms.length; b += 2) {
  await Promise.all(syms.slice(b, b + 2).map(async (s) => {
    try {
      const k = await kl(s, '5m', PAGES); if (k.c.length < 600) return;
      const ind = compute(k); const T = trendflex(k); const T3 = trendflex(k, 3); const A = apex(k);
      const from = k.t[220]; span = [Math.min(span[0], from), Math.max(span[1], k.t[k.t.length - 1])];
      for (let i = 220; i < k.c.length - 2; i++) {
        if (T.signal[i]) R.tf5.push({ s, t: k.t[i], ...trade(k, ind, i, T.signal[i], 288) });
        if (T3.signal[i]) R.tf5s3.push({ s, t: k.t[i], ...trade(k, ind, i, T3.signal[i], 288) });
        if (A.signal[i]) R.ax5.push({ s, t: k.t[i], ...trade(k, ind, i, A.signal[i], 288) });
        const sd = ind.st.dir[i]; if (sd && ind.st.dir[i - 1] && sd !== ind.st.dir[i - 1]) R.st5.push({ s, t: k.t[i], ...trade(k, ind, i, sd, 288) });
      }
      // aynı dönem 15dk TrendFlex (karşılaştırma)
      const k15 = await kl(s, '15m', 1); const ind15 = compute(k15); const T15 = trendflex(k15); const T153 = trendflex(k15, 3);
      for (let i = 220; i < k15.c.length - 2; i++) { if (k15.t[i] < from) continue; if (T15.signal[i]) R.tf15.push({ s, t: k15.t[i], ...trade(k15, ind15, i, T15.signal[i], 96) }); if (T153.signal[i]) R.tf15s3.push({ s, t: k15.t[i], ...trade(k15, ind15, i, T153.signal[i], 96) }); }
      n++;
    } catch (e) { console.log(s, e.message); }
  }));
}
const days = (span[1] - span[0]) / 864e5;
const avg = (r, f) => (r.length ? r.reduce((t, x) => t + f(x), 0) / r.length : NaN);
const med = (r, f) => { const a = r.map(f).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; };
const halves = (r) => { const a = [...r].sort((x, y) => x.t - y.t); const m = a.length >> 1; return [a.slice(0, m), a.slice(m)]; };
console.log(`\n=== 5dk · ${n} sembol · ${days.toFixed(1)} gün ===`);
for (const [nm, r] of [['TrendFlex 5dk hass.4 ', R.tf5], ['TrendFlex 5dk hass.3 ', R.tf5s3], ['TrendFlex 15dk hass.4', R.tf15], ['TrendFlex 15dk hass.3', R.tf15s3], ['MyTeci Apex 5dk      ', R.ax5], ['Supertrend 5dk       ', R.st5]]) {
  const [o, nn] = halves(r);
  console.log(`${nm} sinyal ${String(r.length).padStart(6)} (günde toplam ${(r.length / days).toFixed(0)}, sembol başı ${(r.length / n / days).toFixed(2)}) · ort R ${avg(r, (x) => x.r).toFixed(3).padStart(6)} · TP1 %${(100 * avg(r, (x) => +x.win)).toFixed(0)} · medyan en iyi hareket %${(100 * med(r, (x) => x.best)).toFixed(2)} · medyan stop %${med(r, (x) => x.stopPct).toFixed(2)} · eski yarı R ${avg(o, (x) => x.r).toFixed(3)} / yeni yarı R ${avg(nn, (x) => x.r).toFixed(3)}`);
}
