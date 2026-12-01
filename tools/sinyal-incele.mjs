// Gönderilmiş bir sinyalin o anki gösterge durumunu yeniden hesaplar (grafikte neden görünmüyor sorusu için).
// Kullanım: node tools/sinyal-incele.mjs ETHUSDT 15m 2026-12-01T12:45Z [1|-1]
import * as B from '../src/binance.js';
import { config } from '../src/config.js';
import { compute, wtDot, confluenceAt, coreEvents } from '../src/analyze.js';

const [symbol, tf, barIso, dirArg = '1'] = process.argv.slice(2);
const dir = Number(dirArg);
const k = await B.klines(symbol, tf, 1000, true); // açık mum dahil (erken uyarılar için)
const idx = k.t.indexOf(Date.parse(barIso));
if (idx < 0) throw new Error('mum bulunamadı');
const cut = Object.fromEntries(Object.entries(k).map(([key, v]) => [key, Array.isArray(v) ? v.slice(0, idx + 1) : v]));
cut.livePrice = cut.c[idx];
const ind = compute(cut);
const tr = (t) => new Date(t + 3 * 3600e3).toISOString().slice(11, 16) + ' TR';
for (let i = idx - 6; i <= idx; i++) {
  const w = wtDot(ind, i);
  console.log(`${tr(k.t[i])} o${k.o[i]} c${k.c[i]} | WT1 ${ind.wt.wt1[i].toFixed(1)} WT2 ${ind.wt.wt2[i].toFixed(1)} son yuvarlak ${w.dir === 1 ? 'yeşil' : w.dir === -1 ? 'kırmızı' : '-'} ${w.barsAgo} mum önce | RSI ${ind.rsi[i].toFixed(1)} MA ${ind.rsiMa[i].toFixed(1)} | K ${ind.stoch.k[i].toFixed(0)} D ${ind.stoch.d[i].toFixed(0)} | MACDh ${ind.macd.hist[i].toFixed(3)}`);
}
const st = confluenceAt(ind, idx, dir, 0, true);
console.log('\nonaylayan:', st.names.join(', '), '| çekirdek 4/4:', st.core);
const d = wtDot(ind, idx);
console.log(`WT kesişim açıklığı: ${d.gap.toFixed(1)} (en az ${config.wtMinGap}) → ${d.gap >= config.wtMinGap ? 'geçer' : 'ELENİR'}`);
for (const e of coreEvents(ind, idx, dir)) console.log(` - ${tr(e.t)} ${e.text}`);
