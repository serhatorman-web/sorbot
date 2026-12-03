// MyTeciApex (kullanıcının TradingView göstergesi, USER;f3c6ae9958c64e7c8c861d9bb1afc1f7) — "Buy" / "Sell" etiketleri.
// Range Filter (EzAlgo tabanlı): smrng = (smoothrng(close,27,1.5) + smoothrng(close,55,Hassasiyet=3)) / 2,
// filtre fiyatı smrng kadar geriden izler. Buy: kapanış filtrenin üstünde + filtre yükseliyor (önceki durum Sell iken).
import { ema } from './indicators.js';

const ok = Number.isFinite;

function smoothrng(x, t, m) {
  const d = x.map((v, i) => (i ? Math.abs(v - x[i - 1]) : NaN));
  return ema(ema(d, t), t * 2 - 1).map((v) => v * m);
}

export function apex(k, sens = 3) {
  const c = k.c; const n = c.length;
  const r1 = smoothrng(c, 27, 1.5), r2 = smoothrng(c, 55, sens);
  const filt = new Array(n).fill(NaN); const signal = new Array(n).fill(0);
  let up = 0, dn = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const r = (r1[i] + r2[i]) / 2; const x = c[i];
    const p = ok(filt[i - 1]) ? filt[i - 1] : 0; // Pine nz()
    filt[i] = !ok(r) ? x : x > p ? (x - r < p ? p : x - r) : (x + r > p ? p : x + r);
    if (i === 0) continue;
    if (filt[i] > filt[i - 1]) { up++; dn = 0; } else if (filt[i] < filt[i - 1]) { dn++; up = 0; }
    const bullC = x > filt[i] && x !== c[i - 1] && up > 0;
    const bearC = x < filt[i] && x !== c[i - 1] && dn > 0;
    const prev = last;
    last = bullC ? 1 : bearC ? -1 : last;
    if (bullC && prev === -1) signal[i] = 1; else if (bearC && prev === 1) signal[i] = -1;
  }
  return { filt, signal };
}
