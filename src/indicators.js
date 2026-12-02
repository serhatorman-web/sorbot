// Bağımlılıksız teknik indikatörler. Tüm fonksiyonlar dizi alır, aynı uzunlukta dizi döner (başta NaN olabilir).
const nanArr = (n) => new Array(n).fill(NaN);
const ok = (x) => Number.isFinite(x);

export function sma(src, len) {
  const out = nanArr(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let s = 0;
    let valid = true;
    for (let j = i - len + 1; j <= i; j++) {
      if (!ok(src[j])) { valid = false; break; }
      s += src[j];
    }
    if (valid) out[i] = s / len;
  }
  return out;
}

function smooth(src, len, alpha) {
  const out = nanArr(src.length);
  let start = src.findIndex(ok);
  if (start < 0 || start + len > src.length) return out;
  let seed = 0;
  for (let j = start; j < start + len; j++) seed += src[j];
  let prev = seed / len;
  out[start + len - 1] = prev;
  for (let i = start + len; i < src.length; i++) {
    const x = ok(src[i]) ? src[i] : prev;
    prev = alpha * x + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}
export const ema = (src, len) => smooth(src, len, 2 / (len + 1));
export const rma = (src, len) => smooth(src, len, 1 / len);

export function highest(src, len) {
  const out = nanArr(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let m = -Infinity;
    for (let j = i - len + 1; j <= i; j++) if (src[j] > m) m = src[j];
    out[i] = ok(m) ? m : NaN;
  }
  return out;
}
export function lowest(src, len) {
  const out = nanArr(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let m = Infinity;
    for (let j = i - len + 1; j <= i; j++) if (src[j] < m) m = src[j];
    out[i] = ok(m) ? m : NaN;
  }
  return out;
}

export function rsi(close, len = 14) {
  const g = nanArr(close.length);
  const l = nanArr(close.length);
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    g[i] = Math.max(d, 0);
    l[i] = Math.max(-d, 0);
  }
  const ag = rma(g, len);
  const al = rma(l, len);
  return ag.map((x, i) => (ok(x) && ok(al[i]) ? (al[i] === 0 ? 100 : 100 - 100 / (1 + x / al[i])) : NaN));
}

export function stochRsi(close, rsiLen = 14, stochLen = 14, kLen = 3, dLen = 3) {
  const r = rsi(close, rsiLen);
  const hi = highest(r, stochLen);
  const lo = lowest(r, stochLen);
  const raw = r.map((x, i) => (ok(hi[i]) && ok(lo[i]) ? (hi[i] === lo[i] ? 50 : ((x - lo[i]) / (hi[i] - lo[i])) * 100) : NaN));
  const k = sma(raw, kLen);
  const d = sma(k, dLen);
  return { k, d };
}

export function macd(close, fast = 12, slow = 26, sig = 9) {
  const f = ema(close, fast);
  const s = ema(close, slow);
  const line = f.map((x, i) => x - s[i]);
  const signal = ema(line, sig);
  const hist = line.map((x, i) => x - signal[i]);
  return { line, signal, hist };
}

export function atr(h, l, c, len = 14) {
  const tr = h.map((x, i) => (i === 0 ? x - l[i] : Math.max(x - l[i], Math.abs(x - c[i - 1]), Math.abs(l[i] - c[i - 1]))));
  return rma(tr, len);
}

// TradingView Supertrend ile aynı algoritma. dir: 1 = yükseliş, -1 = düşüş
export function supertrend(h, l, c, len = 10, mult = 3) {
  const a = atr(h, l, c, len);
  const n = c.length;
  const up = nanArr(n);
  const dn = nanArr(n);
  const dir = new Array(n).fill(0);
  const line = nanArr(n);
  for (let i = 0; i < n; i++) {
    if (!ok(a[i])) continue;
    const hl2 = (h[i] + l[i]) / 2;
    let u = hl2 - mult * a[i];
    let d = hl2 + mult * a[i];
    if (ok(up[i - 1]) && c[i - 1] > up[i - 1]) u = Math.max(u, up[i - 1]);
    if (ok(dn[i - 1]) && c[i - 1] < dn[i - 1]) d = Math.min(d, dn[i - 1]);
    up[i] = u;
    dn[i] = d;
    // TradingView ta.supertrend: kapanış, bu mumun (sıkıştırılmış) bandıyla karşılaştırılır.
    // (02.12: TradingView çıktısıyla karşılaştırıldı, BTC 1sa son 300 mumda dönüşler birebir aynı)
    const pd = dir[i - 1] || 1;
    if (pd === -1 && c[i] > d) dir[i] = 1;
    else if (pd === 1 && c[i] < u) dir[i] = -1;
    else dir[i] = pd;
    line[i] = dir[i] === 1 ? u : d;
  }
  return { dir, line };
}

export function obv(c, v) {
  const out = new Array(c.length).fill(0);
  for (let i = 1; i < c.length; i++) out[i] = out[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0);
  return out;
}

export function cci(h, l, c, len = 20) {
  const tp = c.map((x, i) => (h[i] + l[i] + x) / 3);
  const m = sma(tp, len);
  return tp.map((x, i) => {
    if (!ok(m[i])) return NaN;
    let md = 0;
    for (let j = i - len + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]);
    md /= len;
    return md === 0 ? 0 : (x - m[i]) / (0.015 * md);
  });
}

// Chaikin Money Flow
export function cmf(h, l, c, v, len = 20) {
  const mfv = c.map((x, i) => (h[i] === l[i] ? 0 : (((x - l[i]) - (h[i] - x)) / (h[i] - l[i])) * v[i]));
  const out = nanArr(c.length);
  for (let i = len - 1; i < c.length; i++) {
    let a = 0;
    let b = 0;
    for (let j = i - len + 1; j <= i; j++) { a += mfv[j]; b += v[j]; }
    out[i] = b === 0 ? 0 : a / b;
  }
  return out;
}

// Elliott Wave Oscillator (SMA5 - SMA35), fiyatın %'si olarak
export function ewo(c, fast = 5, slow = 35) {
  const f = sma(c, fast);
  const s = sma(c, slow);
  return f.map((x, i) => ((x - s[i]) / c[i]) * 100);
}

export function momentum(c, len = 10) {
  return c.map((x, i) => (i >= len ? x - c[i - len] : NaN));
}

// Günlük (UTC 00:00) sıfırlanan VWAP
export function vwap(t, h, l, c, v) {
  const out = nanArr(c.length);
  let pv = 0;
  let vv = 0;
  let day = -1;
  for (let i = 0; i < c.length; i++) {
    const d = Math.floor(t[i] / 86400000);
    if (d !== day) { day = d; pv = 0; vv = 0; }
    pv += ((h[i] + l[i] + c[i]) / 3) * v[i];
    vv += v[i];
    out[i] = vv === 0 ? c[i] : pv / vv;
  }
  return out;
}

export function stdev(src, len) {
  const m = sma(src, len);
  return src.map((_, i) => {
    if (!ok(m[i])) return NaN;
    let s = 0;
    for (let j = i - len + 1; j <= i; j++) s += (src[j] - m[i]) ** 2;
    return Math.sqrt(s / len);
  });
}

// DynaRange Oscillator (kullanıcının TradingView göstergesi): EMA10(ohlc4) − EMA18(ohlc4)
export function dynaRange(o, h, l, c) {
  const src = c.map((x, i) => (o[i] + h[i] + l[i] + x) / 4);
  const f = ema(src, 10);
  const s = ema(src, 18);
  return f.map((x, i) => x - s[i]);
}

// Ichimoku bulutu (9/26/52, 26 mum ileri kaydırma). spanA/spanB: o mumdaki bulut sınırları
export function ichimoku(h, l, c, conv = 9, base = 26, spanLen = 52, shift = 26) {
  const hi = (len) => highest(h, len);
  const lo = (len) => lowest(l, len);
  const midOf = (len) => { const a = hi(len); const b = lo(len); return a.map((x, i) => (x + b[i]) / 2); };
  const tenkan = midOf(conv);
  const kijun = midOf(base);
  const a0 = tenkan.map((x, i) => (x + kijun[i]) / 2);
  const b0 = midOf(spanLen);
  const n = c.length;
  const spanA = nanArr(n);
  const spanB = nanArr(n);
  for (let i = shift - 1; i < n; i++) { spanA[i] = a0[i - shift + 1]; spanB[i] = b0[i - shift + 1]; }
  return { tenkan, kijun, spanA, spanB };
}

// WaveTrend Oscillator [WT] (LazyBear): wt1, wt2
export function waveTrend(h, l, c, n1 = 10, n2 = 21) {
  const ap = c.map((x, i) => (h[i] + l[i] + x) / 3);
  const esa = ema(ap, n1);
  const d = ema(ap.map((x, i) => Math.abs(x - esa[i])), n1);
  const ci = ap.map((x, i) => (ok(d[i]) && d[i] !== 0 ? (x - esa[i]) / (0.015 * d[i]) : NaN));
  const wt1 = ema(ci, n2);
  const wt2 = sma(wt1, 4);
  return { wt1, wt2 };
}

// QQE çizgisi (RSI'nin EMA'sı + ATR tabanlı takip bandı)
function qqeLine(c, rsiLen, sf, factor) {
  const wilders = rsiLen * 2 - 1;
  const rsiMa = ema(rsi(c, rsiLen), sf);
  const atrRsi = rsiMa.map((x, i) => (i > 0 ? Math.abs(rsiMa[i - 1] - x) : NaN));
  const dar = ema(ema(atrRsi, wilders), wilders).map((x) => x * factor);
  const n = c.length;
  const line = nanArr(n);
  let lb = NaN; let sb = NaN; let trend = 1;
  for (let i = 1; i < n; i++) {
    const r = rsiMa[i]; const rp = rsiMa[i - 1];
    if (!ok(r) || !ok(dar[i])) continue;
    const nl = r - dar[i]; const ns = r + dar[i];
    const plb = lb; const psb = sb;
    lb = ok(plb) && rp > plb && r > plb ? Math.max(plb, nl) : nl;
    sb = ok(psb) && rp < psb && r < psb ? Math.min(psb, ns) : ns;
    if (ok(psb) && rp <= psb && r > psb) trend = 1;
    else if (ok(plb) && rp >= plb && r < plb) trend = -1;
    line[i] = trend === 1 ? lb : sb;
  }
  return { rsiMa, line };
}

// QQE MOD (Mihkel00): bar = 1 mavi (AL), -1 pembe (SAT), 0 gri. val: ikincil QQE (RsiMa-50)
export function qqeMod(c) {
  const p = qqeLine(c, 6, 5, 3);
  const s = qqeLine(c, 6, 5, 1.61);
  const tl = p.line.map((x) => x - 50);
  const basis = sma(tl, 50);
  const dev = stdev(tl, 50).map((x) => x * 0.35);
  const thr = 3;
  const bar = c.map((_, i) => {
    const a = p.rsiMa[i] - 50; const b = s.rsiMa[i] - 50;
    if (!ok(a) || !ok(b) || !ok(basis[i])) return 0;
    if (b > thr && a > basis[i] + dev[i]) return 1;
    if (b < -thr && a < basis[i] - dev[i]) return -1;
    return 0;
  });
  return { bar, val: s.rsiMa.map((x) => x - 50) };
}
