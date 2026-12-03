// TrendFlex_Algo (kullanıcının TradingView göstergesi, USER;206995749c7b4e67b95c3af8e4060c5d) — "_BUY" / "SELL" etiketleri.
// Özel Supertrend: kaynak KAPANIŞ (hl2 değil), ATR 11 (RMA), çarpan = Sensitivity (varsayılan 4).
// BUY: kapanış çizgiyi yukarı keser VE kapanış ≥ SMA13 · SELL: aşağı keser VE kapanış ≤ SMA13.
import { atr as atrOf, sma } from './indicators.js';

const ok = Number.isFinite;

export function trendflex(k, sens = 4, atrLen = 11, smaLen = 13) {
  const { c, h, l } = k; const n = c.length;
  const a = atrOf(h, l, c, atrLen); const m = sma(c, smaLen);
  const up = new Array(n).fill(NaN), lo = new Array(n).fill(NaN), line = new Array(n).fill(NaN), dir = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (!ok(a[i])) continue;
    let u = c[i] + sens * a[i], d = c[i] - sens * a[i];
    const pu = ok(up[i - 1]) ? up[i - 1] : 0, pd = ok(lo[i - 1]) ? lo[i - 1] : 0; // Pine nz()
    d = d > pd || c[i - 1] < pd ? d : pd;
    u = u < pu || c[i - 1] > pu ? u : pu;
    up[i] = u; lo[i] = d;
    // Pine: dir -1 = yükseliş (çizgi altta), 1 = düşüş; burada 1 = yükseliş olarak çevrilir
    let pdir;
    if (!ok(a[i - 1])) pdir = 1;
    else if (line[i - 1] === pu) pdir = c[i] > u ? -1 : 1;
    else pdir = c[i] < d ? 1 : -1;
    dir[i] = -pdir; line[i] = pdir === -1 ? d : u;
  }
  const signal = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (!ok(line[i]) || !ok(line[i - 1]) || !ok(m[i])) continue;
    if (c[i] > line[i] && c[i - 1] <= line[i - 1] && c[i] >= m[i]) signal[i] = 1;
    else if (c[i] < line[i] && c[i - 1] >= line[i - 1] && c[i] <= m[i]) signal[i] = -1;
  }
  return { line, dir, signal };
}
