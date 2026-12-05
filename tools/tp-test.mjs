// TP testi (05.12): geçmiş SSL/TF sinyallerinde TP1/2/3'e stoptan önce ulaşma, eksi/sırası bozuk TP kontrolü
// Kullanım (repo kökünden): node tools/tp-test.mjs file:///<repo> "" <mum-önbelleği.bin> <çıktı.json>
// TP analizi: geçmiş SSL/TF sinyallerinde şimdiki srPlan TP'leri; inds önbelleğe yazılır (tekrar istek atmamak için)
const R = process.argv[2];
const B = await import(R + '/src/binance.js');
const { compute } = await import(R + '/src/analyze.js');
const L = await import(process.argv[3] || (R + '/src/levels.js'));
const { TREND_TFS } = await import(R + '/src/config.js');
const fs = await import('node:fs'); const v8 = await import('node:v8');
const CACHE = process.argv[4];
const sj = JSON.parse(fs.readFileSync('state/signals.json', 'utf8')); const all = sj.signals || Object.values(sj);
const sigs = all.filter((x) => (x.src === 'ssl' || x.src === 'tf') && x.kind === 'signal');
const syms = [...new Set(sigs.map((x) => x.symbol))];
let K = {}; if (fs.existsSync(CACHE)) K = v8.deserialize(fs.readFileSync(CACHE));
else { await B.pool(syms, 3, async (s) => { try { K[s] = {}; for (const x of TREND_TFS) K[s][x] = await B.klines(s, x, 1500); } catch { delete K[s]; } }); fs.writeFileSync(CACHE, v8.serialize(K)); }
const MS = { '15m': 9e5, '1h': 36e5, '4h': 144e5 };
const rows = [];
for (const sym of Object.keys(K)) {
  const inds = {}; for (const x of TREND_TFS) inds[x] = compute(K[sym][x]);
  for (const s of sigs.filter((x) => x.symbol === sym)) {
    const ind = inds[s.tf]; const T = s.trigT ?? +s.id.split('|').pop() - MS[s.tf]; const i = ind.k.t.indexOf(T); if (i < 0) continue;
    const a = ind.atr[i]; const now = +s.id.split('|').pop(); const p = L.srPlan(inds, s.tf, now, s.dir, s.entry, a); if (p.sl == null) continue;
    const k = ind.k; const hit = [false, false, false]; let stop = false, mfe = 0;
    for (let j = i + 1; j < k.t.length && !stop; j++) { const hs = s.dir === 1 ? k.l[j] <= p.sl : k.h[j] >= p.sl; const fav = s.dir === 1 ? k.h[j] : k.l[j];
      if (hs) { stop = true; break; } mfe = Math.max(mfe, (fav / s.entry - 1) * 100 * s.dir); p.tps.forEach((tp, q) => { if ((fav - tp) * s.dir >= 0) hit[q] = true; }); }
    const Rr = Math.abs(p.sl - s.entry); const tpR = p.tps.map((tp) => Math.abs(tp - s.entry) / Rr); const tpPct = p.tps.map((tp) => (tp / s.entry - 1) * 100 * s.dir);
    rows.push({ sym, tf: s.tf, dir: s.dir, E: s.entry, stopPct: Rr / s.entry * 100, tpR, tpPct, lab: p.tpLabels, hit, stop, mfe, warn: p.warn, neg: p.tps.some((t) => t <= 0) });
  }
}
fs.writeFileSync(process.argv[5] || 'tprows.json', JSON.stringify(rows));
const pc = (f) => (100 * rows.filter(f).length / rows.length).toFixed(1) + '%';
console.log('sinyal', rows.length);
console.log('TP ≤ 0 olan', rows.filter((r) => r.neg).length);
for (let q = 0; q < 3; q++) console.log(`TP${q + 1}: R-kat yedeği (seviye yok) ${pc((r) => /riskin/.test(r.lab[q]))} · ulaşıldı (stoptan önce) ${pc((r) => r.hit[q])} · medyan uzaklık %${[...rows.map((r) => r.tpPct[q])].sort((a, b) => a - b)[rows.length >> 1].toFixed(2)} · medyan R ${[...rows.map((r) => r.tpR[q])].sort((a, b) => a - b)[rows.length >> 1].toFixed(2)}`);
console.log('TP1 öncesi hemen önde seviye uyarısı', pc((r) => r.warn));
console.log('TP3 > %30 uzak', rows.filter((r) => r.tpPct[2] > 30).length, ' TP1 > %15', rows.filter((r) => r.tpPct[0] > 15).length);
const mfeM = [...rows.map((r) => r.mfe)].sort((a, b) => a - b); console.log('stoptan önce en iyi gidiş (MFE) medyan %', mfeM[rows.length >> 1].toFixed(2), ' p25', mfeM[rows.length >> 2].toFixed(2), ' p75', mfeM[(rows.length * 3) >> 2].toFixed(2));
console.log('TP1 medyan %', [...rows.map((r) => r.tpPct[0])].sort((a, b) => a - b)[rows.length >> 1].toFixed(2));
for (const tf of ['15m', '1h', '4h']) { const g = rows.filter((r) => r.tf === tf); const m = (f) => [...g.map(f)].sort((a, b) => a - b)[g.length >> 1];
  console.log(`[${tf}] n=${g.length} stop %${m((r) => r.stopPct).toFixed(2)} TP1 %${m((r) => r.tpPct[0]).toFixed(2)} TP2 %${m((r) => r.tpPct[1]).toFixed(2)} TP3 %${m((r) => r.tpPct[2]).toFixed(2)} · ulaşma TP1 ${(100 * g.filter((r) => r.hit[0]).length / g.length).toFixed(0)}% TP2 ${(100 * g.filter((r) => r.hit[1]).length / g.length).toFixed(0)}% TP3 ${(100 * g.filter((r) => r.hit[2]).length / g.length).toFixed(0)}% · MFE medyan %${m((r) => r.mfe).toFixed(2)}`); }
