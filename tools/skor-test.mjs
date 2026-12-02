// İşlem skoru kalibrasyonu: her yeşil/kırmızı yuvarlak (yuvarlak modu sinyali) için o anki özellikler
// ile sonucun (R, kazanma) ilişkisi. Yönetim komutanla aynı: TP 1R/2R/3R, 1/3 parça, TP1 sonrası stop girişe.
// Kullanım: node tools/skor-test.mjs [tf=15m] [bars=1500]
import fs from 'node:fs';
import { config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, momentumStatus, wtDot, votes } from '../src/analyze.js';

const tf = process.argv[2] || '15m';
const bars = Number(process.argv[3] || 1500);
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf];
const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
const syms = [];
for (const line of txt.split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (!l || l.startsWith('[')) continue; syms.push(...l.split(/\s+/)); }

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
  return { r: r - 0.1 / (dist / entry * 100), win: hit > 0 };
}

const rows = [];
await B.pool(syms, 4, async (s) => {
  try {
    const k = await B.klines(s, tf, bars); if (k.c.length < 400) return;
    const ind = compute(k);
    const last = { 1: -1e9, '-1': -1e9 };
    for (let i = 220; i < k.c.length - 2; i++) {
      const d = wtDot(ind, i);
      if (!d.dir || d.barsAgo !== 0 || i - last[d.dir] < 4) continue;
      last[d.dir] = i;
      const dir = d.dir;
      const ms = momentumStatus(ind, i, dir);
      const vs = votes(ind, i, 0, null).filter((v) => !['WaveTrend'].includes(v.name));
      const net = vs.reduce((t, v) => t + v.vote * dir, 0);
      const ma200 = [ind.ema200?.[i], ind.sma200?.[i]].filter(Number.isFinite);
      rows.push({
        core: ms?.core.length ?? 0, qqe: !!ms?.late.qqe, dyna: !!ms?.late.dyna,
        lvl: d.level * dir, gap: d.gap, net, st: (ind.st.dir[i] || 0) * dir,
        vol: ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 1,
        ...trade(k, ind, i, dir),
      });
    }
  } catch {}
});

const sum = (arr) => { const n = arr.length; if (!n) return '   -'; const r = arr.reduce((t, x) => t + x.r, 0) / n; const w = arr.filter((x) => x.win).length / n; return `n=${String(n).padStart(5)} ort R=${r.toFixed(3).padStart(6)} kazanma=%${(w * 100).toFixed(0)}`; };
console.log(`${tf} · ${rows.length} yuvarlak · tümü: ${sum(rows)}`);
const by = (name, f, keys) => { console.log(`\n${name}`); for (const [label, pred] of keys) console.log(`  ${label.padEnd(16)} ${sum(rows.filter((x) => pred(f(x))))}`); };
by('Çekirdek onay', (x) => x.core, [0, 1, 2, 3, 4].map((n) => [`${n}/4`, (v) => v === n]));
by('QQE MOD yönde', (x) => x.qqe, [['evet', (v) => v], ['hayır', (v) => !v]]);
by('DynaRange yönde', (x) => x.dyna, [['evet', (v) => v], ['hayır', (v) => !v]]);
by('WT seviye (yön)', (x) => x.lvl, [['<-60', (v) => v < -60], ['-60..-30', (v) => v >= -60 && v < -30], ['-30..0', (v) => v >= -30 && v < 0], ['0..30', (v) => v >= 0 && v < 30], ['>=30', (v) => v >= 30]]);
by('WT açıklık', (x) => x.gap, [['<1', (v) => v < 1], ['1-3', (v) => v >= 1 && v < 3], ['3-6', (v) => v >= 3 && v < 6], ['>=6', (v) => v >= 6]]);
by('Gösterge net oy', (x) => x.net, [['<=-6', (v) => v <= -6], ['-5..-2', (v) => v >= -5 && v <= -2], ['-1..1', (v) => v >= -1 && v <= 1], ['2..5', (v) => v >= 2 && v <= 5], ['>=6', (v) => v >= 6]]);
by('Supertrend yönde', (x) => x.st, [['evet', (v) => v === 1], ['hayır', (v) => v !== 1]]);
by('Hacim', (x) => x.vol, [['<0.8x', (v) => v < 0.8], ['0.8-1.5x', (v) => v >= 0.8 && v < 1.5], ['>=1.5x', (v) => v >= 1.5]]);
fs.writeFileSync(new URL(`./skor-veri-${tf}.json`, import.meta.url), JSON.stringify(rows));
