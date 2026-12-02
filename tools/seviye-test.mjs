// Gerçek destek/direnç planı (src/levels.js) ile eski plan (son 10 mum stop + 1/2/3R TP) karşılaştırması.
// Sinyaller: Supertrend dönüşleri ve SSL Hybrid AL/SAT etiketleri. Aynı simülasyon: her TP'de 1/3 kapanır,
// TP1'de stop girişe, 96 mumda kapanış, aynı mumda stop+TP → önce stop. Komisyon %0.1 (gidiş-dönüş) düşülür.
// Kullanım: node tools/seviye-test.mjs 1h
import fs from 'node:fs';
import { TF_MS, config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute } from '../src/analyze.js';
import { srPlan } from '../src/levels.js';

const tf = process.argv[2] || '1h'; const MS = { ...TF_MS, '1d': 864e5 };
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
const res = [];
const sim = (k, i, dir, E, sl, tps) => {
  const dist = Math.abs(E - sl); let stop = sl; let left = 3; let pct = 0; let hit = 0;
  const end = Math.min(k.c.length, i + 97);
  for (let j = i + 1; j < end; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { pct += (left / 3) * ((stop - E) * dir / E) * 100; return { pct, hit, dist }; }
    while (hit < 3 && (dir === 1 ? k.h[j] >= tps[hit] : k.l[j] <= tps[hit])) { pct += ((tps[hit] - E) * dir / E) * 100 / 3; hit++; left--; if (hit === 1) stop = E; }
    if (!left) return { pct, hit, dist };
    if (j === end - 1) { pct += (left / 3) * ((k.c[j] - E) * dir / E) * 100; return { pct, hit, dist, open: end === k.c.length }; }
  }
  return null;
};
await B.pool(syms, 3, async (s) => {
  try {
    const inds = {}; for (const x of ['15m', '1h', '4h', '1d']) inds[x] = compute(await B.klines(s, x, 1500));
    const ind = inds[tf]; const k = ind.k; if (k.c.length < 400) return;
    for (let i = 300; i < k.c.length - 2; i++) {
      const sigs = [];
      if (ind.st.dir[i] && ind.st.dir[i - 1] === -ind.st.dir[i]) sigs.push(['st', ind.st.dir[i]]);
      if (ind.ssl.signal[i]) sigs.push(['ssl', ind.ssl.signal[i]]);
      for (const [sys, dir] of sigs) {
        const E = k.c[i]; const a = ind.atr[i]; const endT = k.t[i] + MS[tf];
        // eski plan
        const sw = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
        const d0 = Math.min(Math.max(Math.abs(E - sw), config.slAtrMin * a), config.slAtrMax * a);
        const o = sim(k, i, dir, E, E - dir * d0, [1, 2, 3].map((r) => E + dir * d0 * r));
        // seviye planı (uygun seviye yoksa bot eski plana döner)
        const p = srPlan(inds, tf, endT, dir, E, a);
        const n = p.sl != null ? sim(k, i, dir, E, p.sl, p.tps) : o;
        if (!o || !n || o.open || n.open) continue;
        res.push({ sys, t: k.t[i], fb: p.sl == null, o, n, oStop: d0 / E * 100, nStop: n.dist / E * 100, nTp1: p.sl != null ? Math.abs(p.tps[0] - E) / E * 100 : d0 / E * 100, lbl: p.tpLabels?.[0] || '' });
      }
    }
  } catch (e) { console.log(s, e.message); }
});
const av = (a) => a.reduce((t, x) => t + x, 0) / a.length;
const out = [`== ${tf} · ${syms.length} sembol · komisyon %0.1 düşülmüş`];
for (const sys of ['st', 'ssl']) {
  const r = res.filter((x) => x.sys === sys); if (!r.length) continue;
  const s2 = [...r].sort((a, b) => a.t - b.t); const m = s2.length >> 1;
  const line = (lab, g, st) => {
    const P = (x) => av(x.map((y) => g(y).pct - 0.1));
    const Rr = av(r.map((y) => (g(y).pct - 0.1) / st(y)));
    return `  ${lab} işlem başı %${P(r).toFixed(3).padStart(6)} (eski yarı %${P(s2.slice(0, m)).toFixed(3)} / yeni yarı %${P(s2.slice(m)).toFixed(3)}) · ${Rr.toFixed(3)}R · TP1 %${(100 * r.filter((y) => g(y).hit >= 1).length / r.length).toFixed(0)} · TP3 %${(100 * r.filter((y) => g(y).hit >= 3).length / r.length).toFixed(0)} · ort stop %${av(r.map(st)).toFixed(2)}`;
  };
  out.push(`${sys === 'st' ? 'Supertrend' : 'SSL Hybrid'} n=${r.length} · seviye bulunamayan (eski plana dönen) %${(100 * r.filter((x) => x.fb).length / r.length).toFixed(0)}`);
  out.push(line('eski plan  ', (y) => y.o, (y) => y.oStop));
  out.push(line('seviye plan', (y) => y.n, (y) => y.nStop) + ` · ort TP1 uzaklığı %${av(r.map((y) => y.nTp1)).toFixed(2)}`);
  const noL = r.filter((y) => y.lbl.includes('seviye yok')).length; out.push(`  TP1'de seviye bulunamayıp 1R kullanılan: %${(100 * noL / r.length).toFixed(0)}`);
}
console.log(out.join('\n'));
fs.appendFileSync(new URL('../../veri/seviye-sonuc.txt', import.meta.url), out.join('\n') + '\n');
