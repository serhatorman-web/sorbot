// 5dk "sıkışma + sinyal onay 4/4" geriye dönük testi (ör. DUSK 01.12 15:50).
// Sinyal onay 4/4: WaveTrend yuvarlak + RSI + StochRSI + MACD son 3 mumda aynı yöne dönmüş (hacim/mum şartı yok).
// Sıkışma: Bollinger bant genişliği son ~16 saatin en dar dilimi.
// Kullanım: node tools/sikisma-test.mjs
import fs from 'node:fs';
import * as B from '../src/binance.js';
import * as I from '../src/indicators.js';
import { compute, confluenceAt, wtDot } from '../src/analyze.js';

const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const BARS = 1500;
const HOLD = 24; // 2 saat
const data = [];
await B.pool(syms, 4, async ([s, grp]) => {
  try {
    const k = await B.klines(s, '5m', BARS);
    const ind = compute(k);
    const sd = I.stdev(k.c, 20); const ma = I.sma(k.c, 20);
    const bbw = k.c.map((_, i) => (ma[i] > 0 ? (4 * sd[i]) / ma[i] : NaN));
    data.push({ s, grp, k, ind, bbw });
  } catch {}
});
const days = (BARS * 5) / 1440;

// Bant genişliğinin son N mumdaki yüzdelik sırası (0 = en dar)
function pctRank(arr, i, n = 200) {
  const x = arr[i]; let below = 0, cnt = 0;
  for (let j = Math.max(0, i - n); j < i; j++) if (Number.isFinite(arr[j])) { cnt++; if (arr[j] < x) below++; }
  return cnt ? below / cnt : 1;
}

const variants = {
  'sıkışma şartı yok': () => true,
  'bant en dar %30': (d, i) => pctRank(d.bbw, i - 1) <= 0.3,
  'bant en dar %20': (d, i) => pctRank(d.bbw, i - 1) <= 0.2,
  'bant en dar %10': (d, i) => pctRank(d.bbw, i - 1) <= 0.1,
};

for (const [name, flt] of Object.entries(variants)) {
  const st = {};
  for (const d of data) {
    const { k, ind } = d;
    const s = (st[d.grp] ||= { n: 0, win: 0, R: 0, up1: 0 });
    const last = { 1: -1e9, '-1': -1e9 };
    for (let i = 250; i < k.c.length - 2; i++) {
      for (const dir of [1, -1]) {
        if (i - last[dir] < 12) continue;
        const c = confluenceAt(ind, i, dir, 0, true);
        if (!c?.core) continue;
        if (wtDot(ind, i).dir !== dir) continue;
        if (!flt(d, i)) continue;
        last[dir] = i; s.n++;
        const a = ind.atr[i]; const entry = k.c[i];
        const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
        let dist = Math.abs(entry - swing);
        dist = Math.min(Math.max(dist, 0.004 * entry), 0.03 * entry);
        let stop = entry - dir * dist, hit = 0, r = 0, done = false, best = 0;
        for (let j = i + 1; j < Math.min(k.c.length, i + 1 + HOLD) && !done; j++) {
          best = Math.max(best, ((dir === 1 ? k.h[j] - entry : entry - k.l[j]) / entry) * 100);
          if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
          while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += hit / 3; stop = entry; } else break; }
          if (hit === 3) done = true;
        }
        if (!done) { const lc = k.c[Math.min(k.c.length - 1, i + HOLD)]; r += (((lc - entry) * dir) / dist) * (3 - hit) / 3; }
        if (hit) s.win++; s.R += r; if (best >= 1) s.up1++;
      }
    }
  }
  for (const [grp, s] of Object.entries(st)) {
    if (!s.n) continue;
    console.log(`${name.padEnd(20)} ${grp.padEnd(6)} → ${(s.n / days).toFixed(1).padStart(6)}/gün · TP1 %${((s.win / s.n) * 100).toFixed(0)} · ort ${(s.R / s.n >= 0 ? '+' : '')}${(s.R / s.n).toFixed(2)}R · 2 saatte ≥%1 hareket: %${((s.up1 / s.n) * 100).toFixed(0)}`);
  }
}
