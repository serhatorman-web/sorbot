// Bütün göstergelerin birlikte ağırlıklandırılması (ridge regresyon, hedef: işlem sonucu R).
// Ağırlıklar her zaman diliminde ESKİ yarıdan öğrenilir, YENİ yarıda (görülmemiş veri) skor dilimleri test edilir.
// Kullanım: node tools/skor-agirlik.mjs  (önce tools/indikator-test.mjs 15m/1h/4h çalıştırılmalı)
import fs from 'node:fs';
import { featuresOf, FEATURES } from '../src/skor.js';

const tfs = ['15m', '1h', '4h'];
// SKOR_VERI=st → Supertrend dönüş verisi (../veri/ind-veri-st-<tf>.json, tools/indikator-test.mjs <tf> 1500 st)
const SRC = process.env.SKOR_VERI === 'st' ? '-st' : '';
const data = Object.fromEntries(tfs.map((t) => [t, JSON.parse(fs.readFileSync(new URL(`../../veri/ind-veri${SRC}-${t}.json`, import.meta.url)))]));
const split = (rows) => { const s = [...rows].sort((a, b) => a.t - b.t); const m = s.length >> 1; return [s.slice(0, m), s.slice(m)]; };

function ridge(rows, lambda = 50) {
  const K = FEATURES.length + 1;
  const A = Array.from({ length: K }, () => new Float64Array(K)); const b = new Float64Array(K);
  for (const r of rows) {
    const x = [1, ...FEATURES.map((f) => featuresOf(r)[f])];
    for (let p = 0; p < K; p++) { b[p] += x[p] * r.r; for (let q = 0; q < K; q++) A[p][q] += x[p] * x[q]; }
  }
  for (let p = 1; p < K; p++) A[p][p] += lambda;
  // Gauss eliminasyonu
  for (let c = 0; c < K; c++) {
    let piv = c; for (let r = c + 1; r < K; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = 0; r < K; r++) if (r !== c) { const m = A[r][c] / A[c][c]; for (let q = c; q < K; q++) A[r][q] -= m * A[c][q]; b[r] -= m * b[c]; }
  }
  return Object.fromEntries(FEATURES.map((f, n) => [f, b[n + 1] / A[n + 1][n + 1]]));
}

// Puan: pozitif ağırlıklı her gösterge lehteyse tam puan, nötrse yarım, aleyhteyse 0; toplam 100'e ölçeklenir
const scoreWith = (w) => { const pos = Object.entries(w).filter(([, v]) => v > 0); const tot = pos.reduce((s, [, v]) => s + v, 0); return (r) => { const f = featuresOf(r); return Math.round(pos.reduce((s, [k, v]) => s + v * (f[k] + 1) / 2, 0) / tot * 100); }; };
const table = (rows, sc, label) => {
  console.log(`  ${label}`);
  for (const [a, b] of [[0, 30], [30, 50], [50, 65], [65, 80], [80, 101]]) {
    const r = rows.filter((x) => { const s = sc(x); return s >= a && s < b; }); const n = r.length;
    if (!n) { console.log(`    ${a}-${b - 1}`.padEnd(12) + ' -'); continue; }
    console.log(`    ${a}-${b - 1}`.padEnd(12) + ` n=${String(n).padStart(5)} ort R=${(r.reduce((t, x) => t + x.r, 0) / n).toFixed(3).padStart(6)} kazanma=%${(100 * r.filter((x) => x.win).length / n).toFixed(0)}`);
  }
};

// 0) Karşılaştırma: önceki (WaveTrend verisiyle öğrenilmiş) skor bu veride
const oldW = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../veri/skor-agirlik-wt-eski.json', import.meta.url))); } catch { return null; } })();
if (oldW && SRC) {
  const oldSc = (r) => { const f = featuresOf(r); f['Çekirdek onay'] = r.core === 4 ? 1 : r.core <= 2 ? -1 : 0; return Math.round(Object.entries(oldW).reduce((t, [k, m]) => t + (m * ((f[k] ?? 0) + 1)) / 2, 0)); };
  for (const t of tfs) table(split(data[t])[1], oldSc, `${t} · YENİ dönem · ÖNCEKİ skor (WaveTrend verisiyle öğrenilmiş)`);
}
// 1) Doğrulama: eski yarıdan öğren, yeni yarıda test
const train = tfs.flatMap((t) => split(data[t])[0]);
const wTrain = ridge(train);
const scT = scoreWith(wTrain);
for (const t of tfs) table(split(data[t])[1], scT, `${t} · YENİ dönem (görülmemiş veri)`);

// 2) Son ağırlıklar: tüm veriyle
const w = ridge(tfs.flatMap((t) => data[t]));
const pos = Object.entries(w).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
const tot = pos.reduce((s, [, v]) => s + v, 0);
const pts = {}; let acc = 0;
pos.forEach(([k, v], n) => { pts[k] = n === pos.length - 1 ? 100 - acc : Math.max(1, Math.round(v / tot * 100)); acc += pts[k]; });
console.log('\nAğırlıklar (puan / 100):'); for (const [k, v] of Object.entries(pts)) console.log(`  ${k.padEnd(22)} ${v}`);
console.log('Etkisiz/ters çıkanlar (0 puan):', Object.entries(w).filter(([, v]) => v <= 0).map(([k]) => k).join(', '));
fs.writeFileSync(new URL('../src/skor-agirlik.json', import.meta.url), JSON.stringify(pts, null, 1) + '\n');
