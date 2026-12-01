// 1 dakikalık hacim patlaması ile erken pump/dump tespiti — geriye dönük test (son ~25 saat, 1dk mumlar).
// Tetik (kapanan 1dk mumda): hacim son 30 dk ortalamasının ≥ VX katı, mum hareketi ≥ minPct ve ≥ 2 ATR(1dk),
// alıcı/satıcı payı ≥ %65, son 2 saatin zirvesi/dibi kırılmış, son 30 dk'da benzer patlama yok.
// Kullanım: node tools/hacim-patlama-test.mjs
import fs from 'node:fs';
import * as B from '../src/binance.js';
import * as I from '../src/indicators.js';

const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const BARS = 1500;
const HOLD = 120; // 2 saat
let BRK = Number(process.argv[2] || 120); // kırılım penceresi (dk)
const data = [];
await B.pool(syms, 4, async ([s, grp]) => {
  try { const k = await B.klines(s, '1m', BARS); data.push({ s, grp, k, atr: I.atr(k.h, k.l, k.c, 14) }); } catch {}
});
const days = BARS / 1440;
const MINPCT = { KRIPTO: 1, NASDAQ: 0.6, EMTIA: 0.3 }; // grup çarpanı

function burstAt(d, i, VX, base) {
  const { k, atr } = d;
  const minPct = base * MINPCT[d.grp];
  let vs = 0; for (let j = i - 31; j <= i - 2; j++) vs += k.v[j];
  const avg = vs / 30;
  if (!(avg > 0) || k.v[i] < VX * avg) return 0;
  const mv = ((k.c[i] - k.o[i]) / k.o[i]) * 100;
  const dir = Math.sign(mv);
  if (!dir || Math.abs(mv) < minPct || Math.abs(k.c[i] - k.o[i]) < 2 * atr[i - 1]) return 0;
  const tk = k.tbv[i] / k.v[i];
  if (dir === 1 ? tk < 0.65 : tk > 0.35) return 0;
  const hi = Math.max(...k.h.slice(i - 1 - BRK, i)); const lo = Math.min(...k.l.slice(i - 1 - BRK, i));
  if (dir === 1 ? k.c[i] <= hi : k.c[i] >= lo) return 0;
  return dir;
}

for (const [VX, base] of [[20, 0.3], [40, 0.3]]) {
  const st = {};
  const dusk = [];
  for (const d of data) {
    const { k, atr } = d;
    const s = (st[d.grp] ||= { n: 0, win: 0, R: 0, up1: 0 });
    let last = -1e9;
    for (let i = 130; i < k.c.length - 2; i++) {
      if (i - last < 30) continue;
      const dir = burstAt(d, i, VX, base);
      if (!dir) continue;
      last = i; s.n++;
      if (d.s === 'DUSKUSDT') dusk.push(new Date(k.t[i] + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' ') + (dir === 1 ? ' LONG' : ' SHORT'));
      const entry = k.c[i]; const a = atr[i];
      const swing = dir === 1 ? Math.min(...k.l.slice(i - 4, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 4, i + 1)) + 0.2 * a;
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
  for (const [grp, s] of Object.entries(st)) {
    if (!s.n) continue;
    console.log(`hacim ≥${String(VX).padStart(2)}x, hareket ≥%${(base * MINPCT[grp]).toFixed(2)} ${grp.padEnd(6)} → ${(s.n / days).toFixed(1).padStart(5)}/gün · TP1 %${((s.win / s.n) * 100).toFixed(0)} · ort ${(s.R / s.n >= 0 ? '+' : '')}${(s.R / s.n).toFixed(2)}R · 2 saatte ≥%1: %${((s.up1 / s.n) * 100).toFixed(0)}`);
  }
  console.log(`   DUSK tetikleri: ${dusk.join(' | ') || '-'}`);
}
