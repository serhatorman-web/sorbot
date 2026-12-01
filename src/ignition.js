// Erken pump / dump tespiti (5dk mumlar, açık mum dahil).
// Amaç: hareket BAŞLARKEN (ilk 5-10 dk) giriş sinyali vermek; 15dk kapanışını beklemeden.
import { config } from './config.js';
import * as I from './indicators.js';

const sgn = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/**
 * k: 5dk mumlar (son eleman açık mum olabilir), i: değerlendirilecek mum.
 * Koşullar (hepsi birlikte):
 *  - Son 2 mumda (≤10 dk) fiyat hareketi ≥ grup eşiği
 *  - Bu 2 mumun hacmi önceki 20 mum ortalamasının ≥ N katı
 *  - Taker (piyasa emri) alım payı pump'ta ≥ %60, dump'ta ≤ %40
 *  - Son 2 saatin zirvesi (pump) / dibi (dump) kırılmış
 */
export function ignitionAt(k, i, group, atr) {
  const T = config.ignition[group] || config.ignition.KRIPTO;
  const L = config.ignitionRangeBars; // 24 × 5dk = 2 saat
  if (i < L + 25) return null;
  const base = k.o[i - 1];
  const mv = ((k.c[i] - base) / base) * 100;
  const dir = sgn(mv);
  if (!dir || Math.abs(mv) < T.pct) return null;
  let vs = 0;
  for (let j = i - 21; j <= i - 2; j++) vs += k.v[j];
  const avgV = vs / 20;
  if (!(avgV > 0)) return null;
  const vol2 = k.v[i] + k.v[i - 1];
  const volX = vol2 / (2 * avgV);
  if (volX < T.vol) return null;
  const taker = vol2 > 0 ? (k.tbv[i] + k.tbv[i - 1]) / vol2 : 0.5;
  if (dir === 1 ? taker < config.ignitionTaker : taker > 1 - config.ignitionTaker) return null;
  const rangeHi = Math.max(...k.h.slice(i - L - 1, i - 1));
  const rangeLo = Math.min(...k.l.slice(i - L - 1, i - 1));
  if (dir === 1 ? k.c[i] <= rangeHi : k.c[i] >= rangeLo) return null;
  // Taze olmalı: son ~70 dk içinde benzer büyüklükte hareket olmamış (geç kalınmış hareketleri ele)
  for (let j = i - 14; j < i - 1; j++) {
    if ((Math.abs(k.c[j] - k.o[j - 1]) / k.o[j - 1]) * 100 >= T.pct * 0.8) return null;
  }

  // Seviyeler: stop kırılan seviyenin (2 saatlik zirve/dip) biraz ötesinde; %minStop–%maxStop arası
  const a = atr[i - 2] || atr[i - 3];
  const entry = k.c[i];
  const breakLevel = dir === 1 ? rangeHi : rangeLo;
  let dist = Math.abs(entry - (breakLevel - dir * 0.3 * a));
  dist = Math.max(dist, (T.minStop / 100) * entry);
  if (dist > (T.maxStop / 100) * entry) return null; // stop çok uzak → hareket zaten çok gitmiş
  const sl = entry - dir * dist;
  const tps = config.tpR.map((R) => entry + dir * dist * R);
  return {
    dir, mv, volX, taker, rangeHi, rangeLo, breakLevel,
    entry, sl, tps, stopPct: (dist / entry) * 100, chaseLimit: entry + dir * dist * 0.3,
  };
}

export function atr5(k) {
  return I.atr(k.h, k.l, k.c, 14);
}
