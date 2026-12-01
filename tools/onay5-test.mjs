// 5dk sinyal onay 4/4 + üst zaman dilimi filtreleri — geriye dönük test (DUSK 15:50, PEPE 16:05 örnekleri).
// Kullanım: node tools/onay5-test.mjs
import fs from 'node:fs';
import * as B from '../src/binance.js';
import { compute, confluenceAt, wtDot, trendOf } from '../src/analyze.js';

const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const BARS = 1500; const HOLD = 24;
const data = [];
await B.pool(syms, 4, async ([s, grp]) => {
  try {
    const k5 = await B.klines(s, '5m', BARS); const k15 = await B.klines(s, '15m', 1000); const k1h = await B.klines(s, '1h', 600);
    data.push({ s, grp, k: k5, ind: compute(k5), i15: compute(k15), i1h: compute(k1h) });
  } catch {}
});
const days = (BARS * 5) / 1440;
const idxAt = (ind, tf, t) => { const a = ind.k.t; let j = a.length - 1; while (j >= 0 && a[j] + tf > t) j--; return j; }; // son kapanmış üst mum

const F = {
  '5dk onay (filtre yok)': () => true,
  '+ 15dk yuvarlak aynı yön': (d, i, dir, j15) => wtDot(d.i15, j15).dir === dir,
  '+ 15dk yuvarlak + 15dk trend ters değil': (d, i, dir, j15) => wtDot(d.i15, j15).dir === dir && trendOf(d.i15, j15) !== -dir,
  '+ 15dk yuvarlak + 1sa trend ters değil': (d, i, dir, j15, j1h) => wtDot(d.i15, j15).dir === dir && trendOf(d.i1h, j1h) !== -dir,
  '+ 15dk yuvarlak taze (≤3 mum)': (d, i, dir, j15) => { const w = wtDot(d.i15, j15); return w.dir === dir && w.barsAgo <= 3; },
  '+ 15dk yuvarlak taze + 1sa ters değil': (d, i, dir, j15, j1h) => { const w = wtDot(d.i15, j15); return w.dir === dir && w.barsAgo <= 3 && trendOf(d.i1h, j1h) !== -dir; },
};

for (const [name, flt] of Object.entries(F)) {
  const st = {}; const ex = [];
  for (const d of data) {
    const { k, ind } = d;
    const s = (st[d.grp] ||= { n: 0, win: 0, R: 0, up1: 0 });
    const last = { 1: -1e9, '-1': -1e9 };
    for (let i = 250; i < k.c.length - 2; i++) {
      const tClose = k.t[i] + 5 * 60e3;
      const j15 = idxAt(d.i15, 15 * 60e3, tClose); const j1h = idxAt(d.i1h, 3600e3, tClose);
      if (j15 < 50 || j1h < 50) continue;
      for (const dir of [1, -1]) {
        if (i - last[dir] < 12) continue;
        const c = confluenceAt(ind, i, dir, 0, true);
        if (!c?.core || wtDot(ind, i).dir !== dir) continue;
        if (!flt(d, i, dir, j15, j1h)) continue;
        last[dir] = i; s.n++;
        if (['DUSKUSDT', '1000PEPEUSDT'].includes(d.s)) ex.push(`${d.s.replace('USDT', '')} ${new Date(k.t[i] + 3 * 3600e3).toISOString().slice(11, 16)} ${dir === 1 ? 'L' : 'S'}`);
        const a = ind.atr[i]; const entry = k.c[i];
        const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
        let dist = Math.min(Math.max(Math.abs(entry - swing), 0.004 * entry), 0.03 * entry);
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
  for (const [grp, s] of Object.entries(st)) if (s.n) console.log(`${name.padEnd(40)} ${grp.padEnd(6)} → ${(s.n / days).toFixed(1).padStart(6)}/gün · TP1 %${((s.win / s.n) * 100).toFixed(0)} · ort ${(s.R / s.n >= 0 ? '+' : '')}${(s.R / s.n).toFixed(2)}R · 2 saatte ≥%1: %${((s.up1 / s.n) * 100).toFixed(0)}`);
  console.log(`   bugünkü DUSK/PEPE: ${ex.filter((x) => /1[5-6]:/.test(x)).join(' | ') || '-'}`);
}
