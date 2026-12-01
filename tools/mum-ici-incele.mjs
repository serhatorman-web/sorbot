// Açık mum içinde sinyal koşullarının dakika dakika durumu ("grafikte 17:15'te vardı, bize 17:20'de geldi" sorusu için).
// 1dk mumlardan açık 15dk/1sa mumunu her dakika için yeniden kurar ve 4/4 onayı + WT açıklığını hesaplar.
// Kullanım: node tools/mum-ici-incele.mjs WLFIUSDT 15m 2026-12-01T14:15:00Z 1
import * as B from '../src/binance.js';
import { config, TF_MS } from '../src/config.js';
import { compute, confluenceAt, wtDot } from '../src/analyze.js';

const [symbol, tf, barIso, dirArg = '1'] = process.argv.slice(2);
const dir = Number(dirArg);
const T = Date.parse(barIso);
const k = await B.klines(symbol, tf, 1000, true);
const idx = k.t.indexOf(T);
if (idx < 0) throw new Error('mum bulunamadı');
const m1 = await B.klines(symbol, '1m', 1000, true);
const tr = (t) => new Date(t + 3 * 3600e3).toISOString().slice(11, 16);
for (let m = 0; m < TF_MS[tf] / 60e3; m++) {
  const upto = T + (m + 1) * 60e3; // bu dakikanın sonu
  const part = m1.t.map((t, j) => j).filter((j) => m1.t[j] >= T && m1.t[j] < upto);
  if (!part.length) break;
  const cut = {};
  for (const [key, v] of Object.entries(k)) cut[key] = Array.isArray(v) ? v.slice(0, idx + 1) : v;
  cut.o[idx] = m1.o[part[0]];
  cut.h[idx] = Math.max(...part.map((j) => m1.h[j]));
  cut.l[idx] = Math.min(...part.map((j) => m1.l[j]));
  cut.c[idx] = m1.c[part.at(-1)];
  cut.v[idx] = part.reduce((s, j) => s + m1.v[j], 0);
  if (cut.tbv) cut.tbv[idx] = part.reduce((s, j) => s + (m1.tbv?.[j] || 0), 0);
  cut.livePrice = cut.c[idx];
  const ind = compute(cut);
  const st = confluenceAt(ind, idx, dir, 0, true);
  const d = wtDot(ind, idx);
  console.log(`${tr(upto)} TR fiyat ${cut.c[idx]} | 4/4 ${st.core ? 'EVET' : 'hayır'} (${st.names.filter((n) => ['WaveTrend', 'RSI', 'StochRSI', 'MACD'].includes(n)).join(', ') || '-'}) | WT yuvarlak ${d.dir === dir ? 'yön yönünde' : 'ters'} açıklık ${d.gap.toFixed(1)}${d.gap < config.wtMinGap ? ' (zayıf)' : ''}`);
}
