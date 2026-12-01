// Listede olmayan Binance vadeli sembollerini (kripto + hisse) SORBOT kurallarıyla geriye dönük test eder.
// Kullanım: node tools/aday-tarama.mjs  → tools/aday-sonuc.json
import fs from 'node:fs';
import { config, UPPER_TF } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, votes, trendOf, triggerAt } from '../src/analyze.js';

const TF = '1h';
const HOLD = 48; // en fazla 48 mum (2 gün) pozisyonda kal
const PRE_MIN = 71; // vadeli verileri hariç ön puan (canlıda +funding/OI ile ~75)

const txt = fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8');
const listed = new Set(txt.replace(/#.*/g, '').match(/[A-Z0-9]+USDT/g));
const mode = process.argv[2] || 'aday'; // 'aday' = listede olmayanlar, 'liste' = mevcut liste

const [info, tick] = await Promise.all([B.exchangeInfo(), B.tickers24h()]);
const isTradfi = (s) => (info.get(s).contractType || '').includes('TRADIFI');
const syms = [...info.keys()].filter((s) => {
  const t = tick.get(s);
  if (!t) return false;
  if (mode === 'liste') return listed.has(s);
  if (listed.has(s)) return false;
  return t.quoteVolume >= (isTradfi(s) ? config.minQuoteVolume24hTradfi : config.minQuoteVolume24h);
});
console.log(`${mode}: ${syms.length} sembol test edilecek`);

function backtest(inds) {
  const ind = inds[TF];
  const { k } = ind;
  const n = k.c.length;
  const upIdx = (tf, t) => { const a = inds[tf].k.t; let j = a.length - 1; while (j >= 0 && a[j] + (tf === '4h' ? 4 : 24) * 3600e3 > t + 3600e3) j--; return j; };
  const trades = [];
  let lastBar = { 1: -1e9, '-1': -1e9 };
  for (let i = 210; i < n - 2; i++) {
    const st = ind.st.dir;
    let dir; let names;
    if (st[i] && st[i - 1] === -st[i]) { dir = st[i]; names = ['ST']; }
    else {
      const v0 = votes(ind, i, 0, null);
      const b = v0.filter((x) => x.vote === 1).length; const s = v0.filter((x) => x.vote === -1).length;
      dir = b > s ? 1 : s > b ? -1 : 0;
      if (!dir) continue;
      names = triggerAt(ind, i, dir);
      if (!names.length) continue;
    }
    if (i - lastBar[dir] < config.cooldownBars) continue;
    const uppers = UPPER_TF[TF].map((u) => { const j = upIdx(u, k.t[i]); return j > 50 ? trendOf(inds[u], j) : 0; });
    if (uppers.some((u) => u === -dir)) continue;
    const v = votes(ind, i, 0, null);
    const agree = v.filter((x) => x.vote === dir).length; const oppose = v.filter((x) => x.vote === -dir).length;
    const et = trendOf(ind, i);
    let sc = Math.min(35, Math.max(0, ((agree - oppose) / v.length) * 56));
    sc += et === dir ? 10 : et === 0 ? 4 : 0;
    sc += uppers.reduce((a, u) => a + (u === dir ? 15 : u === 0 ? 5 : 0), 0);
    const vr = ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 0;
    sc += vr >= 1.2 ? 5 : vr >= 0.9 ? 2 : 0;
    sc += 3;
    const tb = k.v[i] > 0 ? k.tbv[i] / k.v[i] : 0.5; const tbd = dir === 1 ? tb : 1 - tb;
    sc += tbd >= 0.52 ? 5 : tbd >= 0.48 ? 2 : 0;
    if ((dir === 1 && ind.rsi[i] > 78) || (dir === -1 && ind.rsi[i] < 22)) sc -= 10;
    const minSc = names[0] === 'ST' ? config.stMinScore - 4 : PRE_MIN;
    if (sc < minSc) continue;
    // Seviyeler (canlı ile aynı)
    const a = ind.atr[i]; const entry = k.c[i];
    const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
    const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
    if ((dist / entry) * 100 > config.maxStopPct) continue;
    lastBar[dir] = i;
    // Sonuç: 3 parça TP1/TP2/TP3, TP1 sonrası stop girişe
    let stop = entry - dir * dist; let hit = 0; let r = 0; let done = false;
    for (let j = i + 1; j < Math.min(n, i + 1 + HOLD) && !done; j++) {
      const adverse = dir === 1 ? k.l[j] <= stop : k.h[j] >= stop;
      if (adverse) { r += hit === 0 ? -1 : 0; done = true; break; }
      while (hit < 3) {
        const tp = entry + dir * dist * (hit + 1);
        if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += (hit) / 3; stop = entry; } else break;
      }
      if (hit === 3) done = true;
    }
    if (!done) { const last = k.c[Math.min(n - 1, i + HOLD)]; r += ((last - entry) * dir / dist) * (3 - hit) / 3; }
    trades.push({ dir, hit, r });
  }
  return trades;
}

const results = [];
await B.pool(syms, 4, async (s) => {
  try {
    const inds = {};
    inds['1h'] = compute(await B.klines(s, '1h', 1000));
    inds['4h'] = compute(await B.klines(s, '4h', 499));
    inds['1d'] = compute(await B.klines(s, '1d', 300));
    const tr = backtest(inds);
    const t = tick.get(s);
    const atrPct = (inds['1h'].atr.at(-1) / inds['1h'].k.c.at(-1)) * 100;
    results.push({
      s, tradfi: isTradfi(s), vol24: t.quoteVolume, chg24: t.changePct, atrPct,
      n: tr.length, win: tr.filter((x) => x.hit > 0).length, tp3: tr.filter((x) => x.hit === 3).length,
      totalR: tr.reduce((a, x) => a + x.r, 0), days: inds['1h'].k.c.length / 24,
    });
  } catch (e) { console.log(s, e.message); }
});
fs.writeFileSync(new URL(`./${mode}-sonuc.json`, import.meta.url), JSON.stringify(results, null, 1));
console.log(`bitti: ${results.length}`);
