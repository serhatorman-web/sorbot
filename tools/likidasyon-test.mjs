// Likidasyon ajanı testi (05.12): kapanmış SSL/TrendFlex sinyallerinde 24s likidasyon haritası durumu → TP1 / direkt stop oranı
// Kullanım: node tools/likidasyon-test.mjs file:///<repo yolu> <çıktı.json>  (repo kökünden; coin başına 1 istek)
const R = process.argv[2];
const { get, pool } = await import(R + '/src/binance.js');
const { liqSeviye } = await import(R + '/src/avci.js');
const fs = await import('node:fs');
const sj = JSON.parse(fs.readFileSync('state/signals.json', 'utf8')); const all = sj.signals || Object.values(sj);
const tr = JSON.parse(fs.readFileSync('state/tracking.json', 'utf8')).signals;
const sigs = all.filter((x) => (x.src === 'ssl' || x.src === 'tf') && x.kind === 'signal' && tr[x.id]?.closed && tr[x.id].result !== 'sure');
const syms = [...new Set(sigs.map((x) => x.symbol))];
const OI = new Map();
await pool(syms, 3, async (s) => { try { const oi = await get('/futures/data/openInterestHist', { symbol: s, period: '1h', limit: 500 }); if (oi?.length) OI.set(s, oi); } catch (e) { } });
const rows = [];
for (const x of sigs) {
  const oi = OI.get(x.symbol); if (!oi) continue; const T = +x.id.split('|').pop();
  const k = oi.filter((r) => r.timestamp <= T); if (k.length < 40) continue;
  const o = { t: k.map((r) => r.timestamp), oi: k.map((r) => +r.sumOpenInterest), val: k.map((r) => +r.sumOpenInterestValue) };
  const H = liqSeviye(o, 24, 0.2, 8); if (!H || H.ustUsd + H.altUsd <= 0) continue;
  const lehte = x.dir === 1 ? H.ustKilit : H.altKilit, aleyh = x.dir === 1 ? H.altKilit : H.ustKilit;
  const enb = [...H.ustKilit, ...H.altKilit].sort((a, b) => b.usd - a.usd)[0];
  const enbLehte = lehte.includes(enb); const enbUz = Math.abs(enb.fiyat / x.entry - 1) * 100;
  const pay = (x.dir === 1 ? H.ustUsd : H.altUsd) / (H.ustUsd + H.altUsd);
  const t = tr[x.id]; rows.push({ tf: x.tf, tp1: t.hit >= 1, stop: t.result === 'stop' && t.hit === 0, enbLehte, enbUz, pay, enbUsd: enb.usd, top: H.ustUsd + H.altUsd });
}
const rap = (ad, f) => { const g = rows.filter(f); if (!g.length) return console.log(ad.padEnd(52), 0);
  console.log(ad.padEnd(52), String(g.length).padStart(5), ' TP1 %' + (100 * g.filter((r) => r.tp1).length / g.length).toFixed(1), ' direkt stop %' + (100 * g.filter((r) => r.stop).length / g.length).toFixed(1)); };
fs.writeFileSync(process.argv[3],JSON.stringify(rows));console.log('örnek', rows.length, 'sinyal,', OI.size, 'coin');
rap('TÜMÜ', () => true);
for (const u of [1, 2, 3, 5]) { rap(`en büyük seviye işlem yönünde, ≤%${u}`, (r) => r.enbLehte && r.enbUz <= u); rap(`en büyük seviye TERS yönde, ≤%${u}`, (r) => !r.enbLehte && r.enbUz <= u); }
rap('en büyük seviye işlem yönünde (uzaklık fark etmez)', (r) => r.enbLehte); rap('en büyük seviye ters yönde', (r) => !r.enbLehte);
rap('işlem yönündeki yığın ≥%60 (mevcut hedef kuralına yakın)', (r) => r.pay >= 0.6); rap('dengeli %40-60', (r) => r.pay > 0.4 && r.pay < 0.6); rap('işlem yönündeki yığın ≤%40', (r) => r.pay <= 0.4);
rap('dengeli + en büyük işlem yönünde ≤%3', (r) => r.pay > 0.4 && r.pay < 0.6 && r.enbLehte && r.enbUz <= 3);
rap('dengeli + en büyük ters yönde ≤%3', (r) => r.pay > 0.4 && r.pay < 0.6 && !r.enbLehte && r.enbUz <= 3);
for (const tf of ['15m', '1h', '4h']) { rap(`[${tf}] tümü`, (r) => r.tf === tf); rap(`[${tf}] en büyük işlem yönünde ≤%3`, (r) => r.tf === tf && r.enbLehte && r.enbUz <= 3); rap(`[${tf}] en büyük ters ≤%3`, (r) => r.tf === tf && !r.enbLehte && r.enbUz <= 3); }

rap("CANLI KURAL hedef: işlem yönü >1.3x ters (ajan ✅)", (r) => r.pay > 1.3/2.3);
rap("CANLI KURAL hedef değil", (r) => !(r.pay > 1.3/2.3));
rap("ters yön >1.3x işlem yönü", (r) => r.pay < 1/2.3);
for (const tf of ["15m","1h","4h"]) { rap("["+tf+"] hedef ✅", (r) => r.tf===tf && r.pay > 1.3/2.3); rap("["+tf+"] hedef değil", (r) => r.tf===tf && !(r.pay > 1.3/2.3)); }
const gun = {}; for (const r of rows) {}
