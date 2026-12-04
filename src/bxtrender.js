// B-Xtrender @Puppytherapy (TradingView PUB;81d7TnzXX0jmUL2faKtYTx2IDTs9O7RQ) — yeşil/kırmızı noktalar.
// short = RSI(EMA(c,5) − EMA(c,20), 15) − 50 · ma = T3(short, 5) · yeşil nokta: ma yukarı döndü, kırmızı nokta: ma aşağı döndü.
import { ema, rsi } from './indicators.js';

const ok = Number.isFinite;

function t3(src, len) {
  const e1 = ema(src, len), e2 = ema(e1, len), e3 = ema(e2, len), e4 = ema(e3, len), e5 = ema(e4, len), e6 = ema(e5, len);
  const b = 0.7, c1 = -b * b * b, c2 = 3 * b * b + 3 * b * b * b, c3 = -6 * b * b - 3 * b - 3 * b * b * b, c4 = 1 + 3 * b + b * b * b + 3 * b * b;
  return e6.map((_, i) => c1 * e6[i] + c2 * e5[i] + c3 * e4[i] + c4 * e3[i]);
}

export function bxtrender(k, s1 = 5, s2 = 20, s3 = 15) {
  const c = k.c; const n = c.length;
  const a = ema(c, s1), b = ema(c, s2);
  const diff = a.map((v, i) => (ok(v) && ok(b[i]) ? v - b[i] : NaN));
  const short = rsi(diff, s3).map((v) => v - 50);
  const ma = t3(short, 5);
  const signal = new Array(n).fill(0);
  for (let i = 2; i < n; i++) {
    if (!ok(ma[i]) || !ok(ma[i - 1]) || !ok(ma[i - 2])) continue;
    if (ma[i] > ma[i - 1] && ma[i - 1] < ma[i - 2]) signal[i] = 1; // yeşil nokta
    else if (ma[i] < ma[i - 1] && ma[i - 1] > ma[i - 2]) signal[i] = -1; // kırmızı nokta
  }
  return { short, ma, signal };
}
