// Gelmeyen sinyal denetimi: son N saatte (varsayılan 12) grafikte oluşan Supertrend dönüşü ve SSL AL/SAT etiketleri gönderilmiş mi? Kullanım: node tools/kacan-denetim.mjs 12
import * as B from '../src/binance.js'; import { ssl } from '../src/ssl.js'; import { supertrend } from '../src/indicators.js';
import { loadSymbols, loadJson } from '../src/symbols.js'; import { TF_MS } from '../src/config.js';
const sigs = loadJson('signals.json', { signals: [] }).signals; const from = Date.now() - (+process.argv[2] || 12) * 3600e3, to = Date.now() - 8*60e3;
const tr = (t) => new Date(t + 3*3600e3).toISOString().slice(5,16).replace('T',' ');
const res = { '15m': [0,0], '1h': [0,0], '4h': [0,0] }; const miss = [];
await B.pool([...loadSymbols().keys()], 6, async (sym) => { for (const tf of ['15m','1h','4h']) { try {
  const k = await B.klines(sym, tf); const sd = supertrend(k.h,k.l,k.c,10,3).dir; const sg = ssl(k).signal;
  for (let i = 1; i < k.c.length; i++) { const cT = k.t[i] + TF_MS[tf]; if (cT <= from || cT > to) continue;
    const L = []; if (sd[i] && sd[i-1] === -sd[i]) L.push([sd[i], 0]); if (sg[i]) L.push([sg[i], 1]);
    for (const [d, s] of L) { res[tf][0]++; const ok = sigs.some((x) => x.symbol===sym && x.tf===tf && x.kind==='signal' && x.dir===d && (x.src==='ssl')===!!s && (x.trigT===k.t[i] || (x.sentAt>=cT-60e3 && x.sentAt<=cT+TF_MS[tf]+20*60e3)));
      if (!ok) { res[tf][1]++; miss.push(`${tr(k.t[i])} ${sym} ${tf} ${s?'SSL':'ST'} ${d>0?'AL':'SAT'}`); } } }
} catch (e) { console.log(sym, tf, e.message); } } });
console.log(res); console.log(miss.sort().join('\n'));
