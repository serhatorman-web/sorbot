// Mum içi yuvarlak testi: 15dk mumlar 1dk verisiyle dakika dakika yeniden kurulur. Her eşik (WT açıklığı) için:
// mum içinde gönderilen yuvarlakların yüzde kaçı mum kapanışında da grafikte duruyor ve kapanıştan kaç dk önce geliyor.
// Kullanım: node tools/canli-yuvarlak-test.mjs [sembol sayısı=40]
import * as B from '../src/binance.js';
import { loadSymbols } from '../src/symbols.js';
import { compute, wtDot } from '../src/analyze.js';

const N = Number(process.argv[2] || 40);
const syms = [...loadSymbols().keys()].slice(0, N);
const TH = [1, 2, 3, 4, 5];
const st = Object.fromEntries(TH.map((t) => [t, { sent: 0, kept: 0, early: 0 }]));
let closedDots = 0;
await B.pool(syms, 4, async (sym) => {
  try {
    const k = await B.klines(sym, '15m', 499, true);
    const m1 = await B.klines(sym, '1m', 1000, true);
    const n = k.c.length;
    for (let idx = n - 60; idx < n - 1; idx++) {
      const T = k.t[idx];
      const cut = {};
      for (const [key, v] of Object.entries(k)) cut[key] = Array.isArray(v) ? v.slice(0, idx + 1) : v;
      const fin = wtDot(compute(cut), idx);
      const closeDot = fin.barsAgo === 0 ? fin.dir : 0;
      if (closeDot) closedDots++;
      const first = {};
      for (let m = 0; m < 14; m++) {
        const part = []; for (let j = 0; j < m1.t.length; j++) if (m1.t[j] >= T && m1.t[j] < T + (m + 1) * 60e3) part.push(j);
        if (!part.length) break;
        cut.h = k.h.slice(0, idx + 1); cut.l = k.l.slice(0, idx + 1); cut.c = k.c.slice(0, idx + 1);
        cut.h[idx] = Math.max(...part.map((j) => m1.h[j])); cut.l[idx] = Math.min(...part.map((j) => m1.l[j])); cut.c[idx] = m1.c[part.at(-1)];
        const d = wtDot(compute(cut), idx);
        if (d.barsAgo !== 0 || !d.dir) continue;
        for (const t of TH) if (!first[t] && d.gap >= t) first[t] = { dir: d.dir, m };
      }
      for (const t of TH) if (first[t]) { st[t].sent++; if (first[t].dir === closeDot) st[t].kept++; st[t].early += 14 - first[t].m; }
    }
  } catch { /* atla */ }
});
console.log(`${syms.length} sembol · son ~15 saat 15dk mum · kapanışta grafikte kalan yuvarlak: ${closedDots}`);
for (const t of TH) {
  const s = st[t];
  console.log(`açıklık ≥${t}: mum içinde gönderilen ${s.sent} · kapanışta duran %${s.sent ? ((s.kept / s.sent) * 100).toFixed(0) : '-'} · kapanıştan ort. ${s.sent ? (s.early / s.sent).toFixed(1) : '-'} dk önce`);
}
