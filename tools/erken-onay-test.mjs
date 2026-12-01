// Erken giriş testi: WaveTrend yuvarlağı + 2 onay (3/4) şu anki 4/4'ten daha mı iyi?
// Yönetim komutanla aynı (TP 1R/2R/3R, 1/3 parça, TP1 sonrası stop girişe). Net R: %0.10 gidiş-dönüş komisyon düşülür.
// Kullanım: node tools/erken-onay-test.mjs [tf=15m] [bars=1500]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, confluenceAt, wtDot } from '../src/analyze.js';

const tf = process.argv[2] || '15m';
const bars = Number(process.argv[3] || 1500);
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf];
const COOLDOWN = 4;
const FEE = 0.001;
const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const data = [];
await B.pool(syms, 4, async ([s, grp]) => { try { const k = await B.klines(s, tf, bars); if (k.c.length > 300) data.push({ grp, k, ind: compute(k) }); } catch {} });
const days = (bars * { '15m': 15, '1h': 60, '4h': 240 }[tf]) / 1440;

const OTHERS = ['RSI', 'StochRSI', 'MACD'];
const VARIANTS = [
  ['4/4 (şu anki)', (names) => OTHERS.every((n) => names.includes(n))],
  ['3/4 (yuvarlak + 2 onay)', (names) => OTHERS.filter((n) => names.includes(n)).length >= 2],
  ['3/4 ama MACD şart (yuvarlak + MACD + 1)', (names) => names.includes('MACD') && OTHERS.filter((n) => names.includes(n)).length >= 2],
];

function trade(k, ind, i, dir) {
  const a = ind.atr[i]; const entry = k.c[i];
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
  const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
  let stop = entry - dir * dist, hit = 0, r = 0, done = false;
  const end = Math.min(k.c.length, i + 1 + HOLD);
  for (let j = i + 1; j < end && !done; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
    while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += hit / 3; stop = entry; } else break; }
    if (hit === 3) done = true;
  }
  if (!done) { const lc = k.c[end - 1]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
  return { r, net: r - (FEE * entry) / dist, win: hit > 0 };
}

console.log(`${tf} · ${data.length} sembol · ${days.toFixed(0)} gün`);
for (const [name, f] of VARIANTS) {
  const stat = {};
  for (const { grp, k, ind } of data) {
    const lastAt = { 1: -1e9, '-1': -1e9 };
    for (let i = 220; i < k.c.length - 2; i++) {
      for (const dir of [1, -1]) {
        if (i - lastAt[dir] < COOLDOWN) continue;
        const c = confluenceAt(ind, i, dir, 0, true);
        if (!c?.names.includes('WaveTrend') || !f(c.names)) continue;
        if (wtDot(ind, i).dir !== dir) continue;
        lastAt[dir] = i;
        const { r, net, win } = trade(k, ind, i, dir);
        for (const key of [grp, 'TOPLAM']) { const s = (stat[key] ||= { n: 0, win: 0, R: 0, N: 0 }); s.n++; s.win += win; s.R += r; s.N += net; }
      }
    }
  }
  console.log(`\n== ${name}`);
  for (const [grp, s] of Object.entries(stat).sort(([a], [b]) => (a === 'TOPLAM') - (b === 'TOPLAM'))) {
    const f2 = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(3)}R`;
    console.log(`  ${grp.padEnd(7)} ${String(s.n).padStart(5)} sinyal (${(s.n / days).toFixed(1)}/gün) · TP1 %${(s.win / s.n * 100).toFixed(0)} · ort ${f2(s.R / s.n)} · komisyon sonrası ${f2(s.N / s.n)}`);
  }
}
