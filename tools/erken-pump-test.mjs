// Erken pump/dump tespitinin son ~5 günlük 5dk verideki başarısı (farklı eşiklerle).
// Kullanım: node tools/erken-pump-test.mjs
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { ignitionAt, atr5 } from '../src/ignition.js';

const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const HOLD = 36; // 3 saat
const sets = { // grup → [pct, vol] varyasyonları
  KRIPTO: [[1, 4], [1.2, 4], [1.5, 4]],
  NASDAQ: [[0.5, 3], [0.5, 4], [0.7, 4]],
  EMTIA: [[0.4, 3], [0.5, 4]],
};
const data = [];
await B.pool(syms, 4, async ([s, grp]) => {
  try { const k = await B.klines(s, '5m', 1500); data.push({ s, grp, k, atr: atr5(k) }); } catch {}
});
const days = 1500 * 5 / 1440;
for (const [grp, list] of Object.entries(sets)) {
  for (const [pct, vol] of list) {
    config.ignition[grp].pct = pct; config.ignition[grp].vol = vol;
    let n = 0, win = 0, R = 0, mfe = 0;
    for (const { grp: gg, k, atr } of data) {
      if (gg !== grp) continue;
      let last = -1e9;
      for (let i = 60; i < k.c.length - 2; i++) {
        if (i - last < 12) continue; // 60 dk tekrar engeli
        const sig = ignitionAt(k, i, grp, atr);
        if (!sig) continue;
        last = i; n++;
        const { dir, entry } = sig; const dist = Math.abs(entry - sig.sl);
        let stop = sig.sl, hit = 0, r = 0, done = false, best = 0;
        for (let j = i + 1; j < Math.min(k.c.length, i + 1 + HOLD) && !done; j++) {
          best = Math.max(best, ((dir === 1 ? k.h[j] - entry : entry - k.l[j]) / dist));
          if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
          while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += hit / 3; stop = entry; } else break; }
          if (hit === 3) done = true;
        }
        if (!done) { const lc = k.c[Math.min(k.c.length - 1, i + HOLD)]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
        if (hit) win++; R += r; mfe += best;
      }
    }
    console.log(`${grp.padEnd(6)} %${String(pct).padEnd(4)} ${String(vol).padStart(2)}x → ${(n / days).toFixed(1).padStart(5)}/gün · TP1 %${n ? (win / n * 100).toFixed(0) : '-'} · ort R ${n ? (R / n).toFixed(2) : '-'} · ort. en iyi ${n ? (mfe / n).toFixed(1) : '-'}R`);
  }
}
