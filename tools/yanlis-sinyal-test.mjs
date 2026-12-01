// ETH 01.12 16:00 tipi yanlış sinyalleri eleyen filtrelerin testi (4/4 sinyallere ek şart olarak).
// ETH'de: WT kesişimi çok zayıftı (WT1−WT2 = 1 puan), MACD histogramı hâlâ ters taraftaydı (sadece dönmüştü).
// Her filtre için: kaç sinyal elendi (kaçan) ve kalanların / elenenlerin komisyon sonrası ortalama R'si.
// Kullanım: node tools/yanlis-sinyal-test.mjs [tf=15m] [bars=1500]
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
  return r - (FEE * entry) / dist;
}

// Sinyalleri bir kez topla, özellikleri kaydet
const sigs = [];
for (const { grp, k, ind } of data) {
  const lastAt = { 1: -1e9, '-1': -1e9 };
  for (let i = 220; i < k.c.length - 2; i++) {
    for (const dir of [1, -1]) {
      if (i - lastAt[dir] < COOLDOWN) continue;
      const c = confluenceAt(ind, i, dir);
      if (!c?.core) continue;
      const dot = wtDot(ind, i);
      if (dot.dir !== dir) continue;
      lastAt[dir] = i;
      const j = i - dot.barsAgo; // yuvarlağın çıktığı mum
      sigs.push({
        grp, R: trade(k, ind, i, dir),
        crossGap: (ind.wt.wt1[j] - ind.wt.wt2[j]) * dir, // kesişim mumundaki açıklık
        nowGap: (ind.wt.wt1[i] - ind.wt.wt2[i]) * dir,
        histSide: ind.macd.hist[i] * dir > 0, // MACD histogramı yön tarafında mı
        lineSide: (ind.macd.line[i] - ind.macd.signal[i]) * dir > 0,
      });
    }
  }
}

const FILTERS = [
  ['WT kesişim açıklığı ≥2', (s) => s.crossGap >= 2],
  ['WT kesişim ≥2 VEYA şu anki ≥2', (s) => s.crossGap >= 2 || s.nowGap >= 2],
  ['WT kesişim ≥2 VEYA şu anki ≥4', (s) => s.crossGap >= 2 || s.nowGap >= 4],
  ['WT kesişim açıklığı ≥4', (s) => s.crossGap >= 4],
  ['WT şu anki açıklık ≥3', (s) => s.nowGap >= 3],
  ['MACD histogramı yön tarafında', (s) => s.histSide],
  ['WT açıklık ≥2 + MACD hist yön tarafında', (s) => s.crossGap >= 2 && s.histSide],
];
const avg = (a) => (a.length ? a.reduce((x, s) => x + s.R, 0) / a.length : NaN);
const f = (x) => (Number.isNaN(x) ? '   -   ' : `${x >= 0 ? '+' : ''}${x.toFixed(3)}R`);
console.log(`${tf} · ${sigs.length} sinyal · hepsi ${f(avg(sigs))} (komisyon sonrası)`);
for (const [name, fn] of FILTERS) {
  const keep = sigs.filter(fn); const drop = sigs.filter((s) => !fn(s));
  const by = (arr, gp) => f(avg(arr.filter((s) => s.grp === gp)));
  console.log(`  ${name.padEnd(40)} elenen %${((drop.length / sigs.length) * 100).toFixed(0).padStart(2)} · kalan ${f(avg(keep))} · elenen ${f(avg(drop))} | kalan K ${by(keep, 'KRIPTO')} N ${by(keep, 'NASDAQ')} E ${by(keep, 'EMTIA')}`);
}
