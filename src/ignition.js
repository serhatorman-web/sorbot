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
  // Hareket sembolün kendi oynaklığına göre ölçülür: son 10 dk hareketi ≥ atrMult × (hareketten önceki ATR).
  // Böylece sakin coinlerde (ör. GRAM) küçük ama anormal hareket de, oynak coinlerde sadece gerçek patlama yakalanır.
  const atrPrev = atr[i - 2];
  if (!dir || !(atrPrev > 0)) return null;
  const mvAtr = Math.abs(k.c[i] - base) / atrPrev;
  if (mvAtr < T.atrMult || Math.abs(mv) < T.minPct) return null;
  let vs = 0;
  for (let j = i - 21; j <= i - 2; j++) vs += k.v[j];
  const avgV = vs / 20;
  if (!(avgV > 0)) return null;
  const vol2 = k.v[i] + k.v[i - 1];
  const volX = vol2 / (2 * avgV);
  if (volX < T.vol) return null;
  const taker = vol2 > 0 ? (k.tbv[i] + k.tbv[i - 1]) / vol2 : 0.5;
  if (dir === 1 ? taker < T.taker : taker > 1 - T.taker) return null;
  const rangeHi = Math.max(...k.h.slice(i - L - 1, i - 1));
  const rangeLo = Math.min(...k.l.slice(i - L - 1, i - 1));
  if (dir === 1 ? k.c[i] <= rangeHi : k.c[i] >= rangeLo) return null;
  // Taze olmalı: son ~70 dk içinde benzer büyüklükte hareket olmamış (geç kalınmış hareketleri ele)
  for (let j = i - 14; j < i - 1; j++) {
    if (atr[j - 2] > 0 && Math.abs(k.c[j] - k.o[j - 1]) / atr[j - 2] >= T.atrMult * 0.8) return null;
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
    dir, mv, mvAtr, volX, taker, rangeHi, rangeLo, breakLevel,
    entry, sl, tps, stopPct: (dist / entry) * 100, chaseLimit: entry + dir * dist * 0.3,
  };
}

/**
 * 1 dakikalık hacim patlaması (sadece kripto): hareketin İLK dakikasında yakalar (ör. DUSK 15:56, 5dk kuralı 15:59'da yakalamıştı).
 * k: 1dk mumlar (kapanmış), i: son kapanan mum. Koşullar: hacim son 30 dk ortalamasının ≥ vol katı, mum hareketi ≥ minPct ve
 * ≥ 2 ATR(1dk), alıcı (dump'ta satıcı) payı ≥ taker, son 1 saatin zirvesi/dibi kırılmış.
 * Test (tools/hacim-patlama-test.mjs, ~25 saat): kriptoda günde ~48, TP1 %52, ort +0.29R; Nasdaq/Emtia'da eksi.
 */
export function burst1mAt(k, i, atr1) {
  const T = config.burst1m;
  if (i < 125) return null;
  let vs = 0;
  for (let j = i - 31; j <= i - 2; j++) vs += k.v[j];
  const avg = vs / 30;
  if (!(avg > 0)) return null;
  const volX = k.v[i] / avg;
  if (volX < T.vol) return null;
  const mv = ((k.c[i] - k.o[i]) / k.o[i]) * 100;
  const dir = sgn(mv);
  if (!dir || Math.abs(mv) < T.minPct || Math.abs(k.c[i] - k.o[i]) < 2 * atr1[i - 1]) return null;
  const taker = k.v[i] > 0 ? k.tbv[i] / k.v[i] : 0.5;
  if (dir === 1 ? taker < T.taker : taker > 1 - T.taker) return null;
  const rangeHi = Math.max(...k.h.slice(i - 61, i));
  const rangeLo = Math.min(...k.l.slice(i - 61, i));
  if (dir === 1 ? k.c[i] <= rangeHi : k.c[i] >= rangeLo) return null;
  const a = atr1[i];
  const entry = k.c[i];
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 4, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 4, i + 1)) + 0.2 * a;
  let dist = Math.abs(entry - swing);
  dist = Math.min(Math.max(dist, 0.004 * entry), 0.03 * entry);
  return {
    dir, mv, mvAtr: Math.abs(k.c[i] - k.o[i]) / atr1[i - 1], volX, taker, rangeHi, rangeLo, breakLevel: dir === 1 ? rangeHi : rangeLo,
    entry, sl: entry - dir * dist, tps: config.tpR.map((R) => entry + dir * dist * R), stopPct: (dist / entry) * 100,
    chaseLimit: entry + dir * dist * 0.3, burst: true,
  };
}

export function atr5(k) {
  return I.atr(k.h, k.l, k.c, 14);
}
