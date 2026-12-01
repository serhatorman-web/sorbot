// Çoklu momentum onayının (RSI, StochRSI, MACD, DynaRange, QQE MOD, WaveTrend) geçmiş başarısı.
// Kullanım: node tools/onay-test.mjs [tf=15m] [bars=1000]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, confluenceAt } from '../src/analyze.js';

const tf = process.argv[2] || '15m';
const bars = Number(process.argv[3] || 1000);
const HOLD = 24;
const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const data = [];
await B.pool(syms, 4, async ([s, grp]) => { try { const k = await B.klines(s, tf, bars); data.push({ grp, k, ind: compute(k) }); } catch {} });
const mins = { '5m': 5, '15m': 15, '1h': 60 }[tf];
const days = (bars * mins) / 1440;

for (const [minF, minA] of [[4, 5], [5, 5], [5, 6]]) {
  const stat = {};
  for (const { grp, k, ind } of data) {
    const st = (stat[grp] ||= { n: 0, win: 0, R: 0 });
    let last = -1e9;
    for (let i = 220; i < k.c.length - 2; i++) {
      if (i - last < 8) continue;
      for (const dir of [1, -1]) {
        const save = config.confluenceMin; config.confluenceMin = minF;
        const c = confluenceAt(ind, i, dir);
        config.confluenceMin = save;
        if (!c || c.aligned < minA) continue;
        last = i; st.n++;
        const a = ind.atr[i]; const entry = k.c[i];
        const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
        const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
        let stop = entry - dir * dist, hit = 0, r = 0, done = false;
        for (let j = i + 1; j < Math.min(k.c.length, i + 1 + HOLD) && !done; j++) {
          if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
          while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += hit / 3; stop = entry; } else break; }
          if (hit === 3) done = true;
        }
        if (!done) { const lc = k.c[Math.min(k.c.length - 1, i + HOLD)]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
        if (hit) st.win++; st.R += r;
        break;
      }
    }
  }
  for (const [grp, s] of Object.entries(stat)) console.log(`${tf} taze≥${minF} hizalı≥${minA} ${grp.padEnd(6)} → ${(s.n / days).toFixed(1).padStart(5)}/gün · TP1 %${s.n ? (s.win / s.n * 100).toFixed(0) : '-'} · ort R ${s.n ? (s.R / s.n).toFixed(2) : '-'}`);
}
