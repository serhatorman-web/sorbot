// Geçmiş bir anda tam taramayı tek sembol için yeniden çalıştırır ve sinyalin neden gitmediğini adım adım yazar.
// Kullanım: node tools/tarama-tekrar.mjs ETHUSDT 15m 2026-12-01T18:45:04Z [canli]
import { config, TF_MS, TREND_TFS, GROUP_BENCHMARK } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, evaluate, confluenceAt, wtDot, trendOf } from '../src/analyze.js';

const [symbol, tf, iso, mode] = process.argv.slice(2);
const now = Date.parse(iso);
const live = mode === 'canli';
const group = 'KRIPTO';
async function load(sym) {
  const inds = {};
  for (const t of TREND_TFS) {
    const k = await B.klines(sym, t, config.klineLimit + 50, true);
    // o anda var olan mumlar: kapanmışlar (+ canlı modda açık mum, kapanış fiyatı yaklaşık)
    const keep = k.t.map((x, i) => i).filter((i) => (live ? k.t[i] <= now : k.t[i] + TF_MS[t] <= now));
    const cut = {};
    for (const [key, v] of Object.entries(k)) cut[key] = Array.isArray(v) ? keep.map((i) => v[i]).slice(-config.klineLimit) : v;
    cut.livePrice = cut.c.at(-1);
    inds[t] = compute(cut);
  }
  return inds;
}
const b = GROUP_BENCHMARK[group];
const inds = await load(symbol);
const bench = b.symbol === symbol ? inds : await load(b.symbol);
const s = evaluate(symbol, tf, inds, bench, { group, benchName: b.name, isBench: b.symbol === symbol, now });
const ind = inds[tf]; const n = ind.k.c.length; const last = n - 1;
console.log(`son mum ${new Date(ind.k.t[last] + 3 * 3600e3).toISOString().slice(11, 16)} TR · evaluate → ${s ? `SİNYAL ${s.dir === 1 ? 'LONG' : 'SHORT'} stop %${s.stopPct.toFixed(2)}` : 'null'}`);
if (s?.trade) console.log(`  İşlem skoru ${s.trade.total}/100 (sınır ${config.minTradeScore}) → ${s.trade.total >= config.minTradeScore ? 'GÖNDERİLİR' : 'GÖNDERİLMEZ'} · ` + Object.entries(s.trade.parts).map(([k, x]) => `${k} ${x.pts}/${x.max}`).join(', '));
for (const dir of [1, -1]) {
  const c = confluenceAt(ind, last, dir);
  if (!c) continue;
  const dot = wtDot(ind, last);
  const a = ind.atr[last];
  console.log(`  ${dir === 1 ? 'LONG' : 'SHORT'}: çekirdek ${c.core} · yuvarlak ${dot.dir} açıklık ${dot.gap.toFixed(1)} · kovalama ${((ind.k.livePrice - ind.k.c[last]) * dir / a).toFixed(2)} ATR`);
  const look = ind.k.l.slice(n - 10); const lookH = ind.k.h.slice(n - 10);
  const swing = dir === 1 ? Math.min(...look) - 0.2 * a : Math.max(...lookH) + 0.2 * a;
  let dist = Math.abs(ind.k.livePrice - swing);
  dist = Math.min(Math.max(dist, config.slAtrMin * a), config.slAtrMax * a);
  console.log(`  stop %${((dist / ind.k.livePrice) * 100).toFixed(2)} (en fazla %${config.maxStopPct}) · trendler ${Object.entries(inds).map(([t, x]) => `${t}:${trendOf(x)}`).join(' ')}`);
}
