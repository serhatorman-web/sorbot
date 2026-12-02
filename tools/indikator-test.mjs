// Bütün indikatörlerin işlem sonucuna etkisi: her yeşil/kırmızı yuvarlakta her göstergenin oyu (sinyal yönüne göre
// +1 lehte / 0 nötr / -1 aleyhte), üst zaman dilimi trendleri, BTC yönü, alıcı oranı, çekirdek onay vb. kaydedilir.
// Yönetim komutanla aynı (TP 1R/2R/3R, 1/3 parça, TP1 sonrası stop girişe), komisyon %0.1 gidiş-dönüş düşülür.
// Kullanım: node tools/indikator-test.mjs [tf=15m] [bars=1500]  → tools/ind-veri-<tf>.json (analiz: tools/indikator-analiz.mjs)
import fs from 'node:fs';
import { config, UPPER_TF, TF_MS } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, momentumStatus, wtDot, votes, trendOf } from '../src/analyze.js';

const tf = process.argv[2] || '15m';
const bars = Number(process.argv[3] || 1500);
const MODE = process.argv[4] || 'wt'; // wt: WaveTrend yuvarlakları · st: Supertrend dönüşleri (ana sinyal, 02.12)
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf];
const MS = { ...TF_MS, '1d': 86400e3 };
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
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0, stopPct: (dist / entry) * 100 };
}

// Sinyal mumu kapandığı anda bilinen son kapanmış üst mum
const upperIdx = (u, closeT, ums) => { let lo = 0, hi = u.k.t.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (u.k.t[m] + ums <= closeT) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const load = async (s, t) => { const k = await B.klines(s, t, 1500); return k.c.length > 60 ? compute(k) : null; };

const btc = { [tf]: await load('BTCUSDT', tf) };
const rows = [];
await B.pool(syms, 3, async (s) => {
  try {
    const k = await B.klines(s, tf, bars); if (k.c.length < 400) return;
    const ind = compute(k);
    const ups = {}; for (const u of UPPER_TF[tf]) ups[u] = await load(s, u);
    const last = { 1: -1e9, '-1': -1e9 };
    for (let i = 220; i < k.c.length - 2; i++) {
      const d = wtDot(ind, i);
      const sd = ind.st.dir;
      const dir = MODE === 'st' ? (sd[i] && sd[i - 1] === -sd[i] ? sd[i] : 0) : d.barsAgo === 0 ? d.dir : 0;
      if (!dir || i - last[dir] < 4) continue;
      last[dir] = i;
      const closeT = k.t[i] + MS[tf];
      const bi = upperIdx(btc[tf], closeT, MS[tf]);
      const btcTrend = bi > 210 ? trendOf(btc[tf], bi) : 0;
      const f = {};
      for (const v of votes(ind, i, btcTrend, 'BTC')) f[v.name] = v.vote * dir;
      UPPER_TF[tf].forEach((u, n) => { const U = ups[u]; const j = U ? upperIdx(U, closeT, MS[u]) : -1; f[`Üst${n + 1} trend (${u})`] = j > 60 ? trendOf(U, j) * dir : 0; });
      f['Kendi trendi'] = trendOf(ind, i) * dir;
      const ms = momentumStatus(ind, i, dir);
      const taker = k.v[i] > 0 ? k.tbv[i] / k.v[i] : 0.5;
      const takerD = dir === 1 ? taker : 1 - taker;
      const vol = ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 1;
      const rsiD = dir === 1 ? ind.rsi[i] : 100 - ind.rsi[i];
      rows.push({
        t: k.t[i], sym: s, f,
        core: ms?.core.length ?? 0, qqeC: ms?.late.qqe ? 1 : 0, dynaC: ms?.late.dyna ? 1 : 0,
        gap: d.dir === dir ? d.gap : 0, lvl: d.level * dir, vol, takerD, rsiD,
        ...trade(k, ind, i, dir),
      });
    }
  } catch (e) { console.log(s, e.message); }
});
fs.writeFileSync(new URL(`../../veri/ind-veri${MODE === 'st' ? '-st' : ''}-${tf}.json`, import.meta.url), JSON.stringify(rows));
console.log(`${tf}: ${rows.length} yuvarlak kaydedildi`);
