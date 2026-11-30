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
    const pd = dir[i - 1] || 1;
    if (pd === -1 && ok(dn[i - 1]) && c[i] > dn[i - 1]) dir[i] = 1;
    else if (pd === 1 && ok(up[i - 1]) && c[i] < up[i - 1]) dir[i] = -1;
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
