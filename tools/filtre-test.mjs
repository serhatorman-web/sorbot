// Sinyal Onay 4/4 için iki ek filtrenin geçmiş testi:
//  WT seviye: LONG'da yeşil yuvarlak aşırı alımda olmasın (seviye < L), SHORT'ta kırmızı yuvarlak aşırı satımda olmasın (> −L)
//  MACD kesişim: histogram dönüşü yetmez, MACD çizgisi sinyal çizgisini son 3 mumda kesmiş olmalı
// Yönetim komutanla aynı: TP1/TP2/TP3 = 1R/2R/3R, 1/3 parça, TP1 sonrası stop girişe; aynı mumda stop önce sayılır.
// Kullanım: node tools/filtre-test.mjs [tf=15m] [bars=1000]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, confluenceAt, wtDot } from '../src/analyze.js';

const tf = process.argv[2] || '15m';
const bars = Number(process.argv[3] || 1000);
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf];
const COOLDOWN = 4;
const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
let g = 'KRIPTO'; const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); const m = l.match(/^\[(.+)\]$/); if (m) { g = m[1]; continue; } for (const s of l.split(/\s+/).filter(Boolean)) syms.push([s, g]); }

const data = [];
await B.pool(syms, 4, async ([s, grp]) => { try { const k = await B.klines(s, tf, bars); if (k.c.length > 300) data.push({ grp, k, ind: compute(k) }); } catch {} });
const days = (bars * { '15m': 15, '1h': 60, '4h': 240 }[tf]) / 1440;

const macdCross = (ind, i, dir) => [i, i - 1, i - 2].some((j) => {
  const a = ind.macd.line, b = ind.macd.signal;
  return dir === 1 ? a[j] > b[j] && a[j - 1] <= b[j - 1] : a[j] < b[j] && a[j - 1] >= b[j - 1];
});
const VARIANTS = [
  ['Şu anki kural', () => true],
  ['WT seviye <53', (ind, i, dir, dot) => dot.level * dir < 53],
  ['WT seviye <30', (ind, i, dir, dot) => dot.level * dir < 30],
  ['WT seviye <0 (sadece dipten)', (ind, i, dir, dot) => dot.level * dir < 0],
  ['MACD gerçek kesişim', (ind, i, dir) => macdCross(ind, i, dir)],
  ['WT <53 + MACD kesişim', (ind, i, dir, dot) => dot.level * dir < 53 && macdCross(ind, i, dir)],
];

function trade(k, ind, i, dir) {
  const a = ind.atr[i]; const entry = k.c[i];
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
  const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
  let stop = entry - dir * dist, hit = 0, r = 0, done = false;
  const end = Math.min(k.c.length, i + 1 + HOLD);
  for (let j = i + 1; j < end && !done; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
    while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += 1 / 3 * hit; stop = entry; } else break; }
    if (hit === 3) done = true;
  }
  if (!done) { const lc = k.c[end - 1]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
  return { r, win: hit > 0 };
}

console.log(`${tf} · ${data.length} sembol · ${days.toFixed(0)} gün · takip ${HOLD} mum`);
for (const [name, f] of VARIANTS) {
  const stat = {};
  for (const { grp, k, ind } of data) {
    const lastAt = { 1: -1e9, '-1': -1e9 };
    for (let i = 220; i < k.c.length - 2; i++) {
      for (const dir of [1, -1]) {
        if (i - lastAt[dir] < COOLDOWN) continue;
        const c = confluenceAt(ind, i, dir);
        if (!c?.core) continue;
        const dot = wtDot(ind, i);
        if (dot.dir !== dir || !f(ind, i, dir, dot)) continue;
        lastAt[dir] = i;
        const { r, win } = trade(k, ind, i, dir);
        for (const key of [grp, 'TOPLAM']) { const s = (stat[key] ||= { n: 0, win: 0, R: 0 }); s.n++; s.win += win; s.R += r; }
      }
    }
  }
  console.log(`\n== ${name}`);
  for (const [grp, s] of Object.entries(stat).sort(([a], [b]) => (a === 'TOPLAM') - (b === 'TOPLAM'))) {
    console.log(`  ${grp.padEnd(7)} ${String(s.n).padStart(5)} sinyal (${(s.n / days).toFixed(1)}/gün) · TP1 %${(s.win / s.n * 100).toFixed(0)} · ort ${(s.R / s.n >= 0 ? '+' : '')}${(s.R / s.n).toFixed(3)}R · toplam ${s.R.toFixed(0)}R`);
  }
}
