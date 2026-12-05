// Stop kuralı testi (05.12): eski levels.js (git show HEAD~1:src/levels.js) ile şimdiki srPlan; geçmiş SSL/TF sinyallerinde TP1 mi stop mu önce
// Kullanım (repo kökünden): node tools/stop-test.mjs file:///<repo> file:///<eski-levels.mjs>  (coin başına 4 istek)
// Eski (bölge) ve yeni (son tepe/dip) stop: geçmiş SSL/TF sinyallerinde TP1 mi stop mu önce geldi
const R = process.argv[2];
const B = await import(R + '/src/binance.js');
const { compute } = await import(R + '/src/analyze.js');
const YENI = await import(R + '/src/levels.js');
const ESKI = await import(process.argv[3]);
const { TREND_TFS } = await import(R + '/src/config.js');
const fs = await import('node:fs');
const sj = JSON.parse(fs.readFileSync('state/signals.json', 'utf8')); const all = sj.signals || Object.values(sj);
const sigs = all.filter((x) => (x.src === 'ssl' || x.src === 'tf') && x.kind === 'signal');
const syms = [...new Set(sigs.map((x) => x.symbol))];
const MS = { '15m': 9e5, '1h': 36e5, '4h': 144e5 };
const sim = (ind, i0, dir, E, sl, tp) => { const k = ind.k; for (let j = i0; j < k.t.length; j++) { const hs = dir === 1 ? k.l[j] <= sl : k.h[j] >= sl, ht = dir === 1 ? k.h[j] >= tp : k.l[j] <= tp; if (hs && ht) return 'stop'; if (hs) return 'stop'; if (ht) return 'tp'; } return null; };
const rows = [];
await B.pool(syms, 3, async (sym) => {
  let inds; try { inds = {}; for (const x of TREND_TFS) inds[x] = compute(await B.klines(sym, x, 1500)); } catch (e) { return; }
  for (const s of sigs.filter((x) => x.symbol === sym)) {
    const ind = inds[s.tf]; if (!ind) continue; const T = s.trigT ?? +s.id.split('|').pop() - MS[s.tf]; const i = ind.k.t.indexOf(T); if (i < 0) continue;
    const a = ind.atr[i]; const now = +s.id.split('|').pop();
    const o = ESKI.srPlan(inds, s.tf, now, s.dir, s.entry, a), n = YENI.srPlan(inds, s.tf, now, s.dir, s.entry, a);
    if (o.sl == null || n.sl == null) continue;
    rows.push({ tf: s.tf, deg: Math.abs(o.sl - n.sl) > 1e-12, oPct: Math.abs(o.sl / s.entry - 1) * 100, nPct: Math.abs(n.sl / s.entry - 1) * 100,
      o: sim(ind, i + 1, s.dir, s.entry, o.sl, o.tps[0]), n: sim(ind, i + 1, s.dir, s.entry, n.sl, n.tps[0]),
      oR: Math.abs(o.tps[0] - s.entry) / Math.abs(o.sl - s.entry), nR: Math.abs(n.tps[0] - s.entry) / Math.abs(n.sl - s.entry) });
  }
});
const med = (a) => { const q = [...a].sort((x, y) => x - y); return q[Math.floor(q.length / 2)]; };
const rap = (ad, g) => { const c = (k) => g.filter((r) => r[k]); const fin = (k) => g.filter((r) => r[k] != null);
  const tpO = fin('o').filter((r) => r.o === 'tp').length / fin('o').length, tpN = fin('n').filter((r) => r.n === 'tp').length / fin('n').length;
  // beklenen R: TP1'de +TP1/stop oranı, stopta -1 (kâr R cinsinden)
  const evO = fin('o').reduce((s, r) => s + (r.o === 'tp' ? r.oR : -1), 0) / fin('o').length, evN = fin('n').reduce((s, r) => s + (r.n === 'tp' ? r.nR : -1), 0) / fin('n').length;
  const pnlO = fin('o').reduce((s, r) => s + (r.o === 'tp' ? r.oR * r.oPct : -r.oPct), 0) / fin('o').length, pnlN = fin('n').reduce((s, r) => s + (r.n === 'tp' ? r.nR * r.nPct : -r.nPct), 0) / fin('n').length;
  console.log(`${ad.padEnd(26)} n=${String(g.length).padStart(4)} | stop medyan %${med(g.map((r) => r.oPct)).toFixed(2)} → %${med(g.map((r) => r.nPct)).toFixed(2)} | TP1 önce %${(100 * tpO).toFixed(1)} → %${(100 * tpN).toFixed(1)} | işlem başı ort. %${pnlO.toFixed(2)} → %${pnlN.toFixed(2)}`); void c; void evO; void evN; };
console.log('sinyal', rows.length);
rap('TÜMÜ', rows); rap('stopu değişenler', rows.filter((r) => r.deg));
for (const tf of ['15m', '1h', '4h']) rap(`[${tf}] stopu değişenler`, rows.filter((r) => r.deg && r.tf === tf));
