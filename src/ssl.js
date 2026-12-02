// SSL HYBRID ADVANCED (traderharikrishna, Mihkel00 SSL Hybrid tabanlı) — varsayılan ayarlar:
// Baseline HMA 55 + Keltner kanalı (EMA(TR,55) × 0.2), SSL1 HMA 55 (high/low), SSL2 JMA 5, EXIT HMA 15.
// "Buy/Sell" etiketi = kapanışın EXIT çizgisini kesmesi (SSL-HYBRID, filtre yok).
const wma = (a, n) => {
  const out = new Array(a.length).fill(NaN); const d = (n * (n + 1)) / 2;
  for (let i = n - 1; i < a.length; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[i - j] * (n - j); out[i] = s / d; }
  return out;
};
export const hma = (a, n) => {
  const h = wma(a, Math.floor(n / 2)), f = wma(a, n);
  return wma(a.map((_, i) => 2 * h[i] - f[i]).map((x) => (Number.isFinite(x) ? x : 0)), Math.round(Math.sqrt(n)))
    .map((x, i) => (i < n + Math.round(Math.sqrt(n)) ? NaN : x));
};
export function jma(a, len, phase = 3, power = 1) {
  const pr = phase < -100 ? 0.5 : phase > 100 ? 2.5 : phase / 100 + 1.5;
  const beta = (0.45 * (len - 1)) / (0.45 * (len - 1) + 2); const alpha = beta ** power;
  let e0 = 0, e1 = 0, e2 = 0, j = 0; const out = [];
  for (const x of a) { e0 = (1 - alpha) * x + alpha * e0; e1 = (x - e0) * (1 - beta) + beta * e1; e2 = (e0 + pr * e1 - j) * (1 - alpha) ** 2 + alpha ** 2 * e2; j = e2 + j; out.push(j); }
  return out;
}
const hlv = (c, hi, lo) => { const o = []; let s = 0; for (let i = 0; i < c.length; i++) { s = c[i] > hi[i] ? 1 : c[i] < lo[i] ? -1 : s; o.push(s); } return o; };

export function ssl(k, len = 55, len2 = 5, len3 = 15, multy = 0.2) {
  const { c, h, l } = k; const n = c.length;
  const tr = c.map((_, i) => (i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i]));
  const rma = []; const a = 2 / (len + 1); tr.forEach((x, i) => rma.push(i ? a * x + (1 - a) * rma[i - 1] : x));
  const base = hma(c, len);
  const baseline = base.map((b, i) => (c[i] > b + rma[i] * multy ? 1 : c[i] < b - rma[i] * multy ? -1 : 0)); // mavi / kırmızı / gri
  const ssl1 = hlv(c, hma(h, len), hma(l, len));
  const ssl2 = hlv(c, jma(h, len2), jma(l, len2));
  const exH = hma(h, len3), exL = hma(l, len3); const ex = hlv(c, exH, exL);
  const exitLine = ex.map((s, i) => (s < 0 ? exH[i] : exL[i]));
  // Buy: close, EXIT çizgisini yukarı keser · Sell: aşağı keser
  const signal = new Array(n).fill(0);
  for (let i = 1; i < n; i++) { if (c[i] > exitLine[i] && c[i - 1] <= exitLine[i - 1]) signal[i] = 1; else if (c[i] < exitLine[i] && c[i - 1] >= exitLine[i - 1]) signal[i] = -1; }
  const lastSig = []; let ls = 0, at = -1e9; for (let i = 0; i < n; i++) { if (signal[i]) { ls = signal[i]; at = i; } lastSig.push({ dir: ls, ago: i - at }); }
  return { baseline, ssl1, ssl2, exit: ex, signal, lastSig };
}
