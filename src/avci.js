// General AVCI — ortak özellik motoru (test aracı tools/general-avci.mjs ve canlı bot aynı hesabı kullanır).
// Kullanıcı 05.12: avcı her mumu kendisi tarar; indikatörler, kırılım/sıkışma/hacim, RSI ısı haritası, BTC'ye karşı güç,
// balina, spot/vadeli akış, likidasyon, fonlama/açık pozisyon, makro radar ve ETF, haber radarı.
import { votes, trendOf } from './analyze.js';
import { TF_MS } from './config.js';

export const MS = { ...TF_MS, '1d': 864e5 };
export const UP = { '15m': ['1h', '4h'], '1h': ['4h', '1d'], '4h': ['1d', '1d'] };
export const BARS24 = { '15m': 96, '1h': 24, '4h': 6 };
const ok = Number.isFinite;
// t dizisinde zamanı ≤ T olan son indeks
export const last = (t, T) => { let lo = 0, hi = t.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] <= T) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
// Tahmini likidasyon haritası (Coinglass mantığı): son 7 günde açık pozisyonun arttığı her saatte açılan pozisyonların
// 10x/25x/50x/100x likidasyon seviyeleri; fiyatın sonradan geçtiği seviyeler silinmiş sayılır. Saat başına: fiyatın %3 ve %8 içinde
// üstteki (short likidasyonu → yukarı mıknatıs) ve alttaki (long likidasyonu) miktar / güncel açık pozisyon
export function liqMap(oi) { const n = oi.t.length; const p = oi.val.map((v, j) => v / oi.oi[j]); const LV = [10, 25, 50, 100]; const out = { u3: new Float64Array(n), d3: new Float64Array(n), u8: new Float64Array(n), d8: new Float64Array(n), u3_24: new Float64Array(n), d3_24: new Float64Array(n), u8_24: new Float64Array(n), d8_24: new Float64Array(n) }; // _24: sadece son 24 saatte açılan pozisyonlar (kullanıcı 05.12)
  for (let h = 1; h < n; h++) { let mn = p[h], mx = p[h]; const ph = p[h];
    for (let j = h - 1; j >= Math.max(1, h - 168); j--) { const d = oi.oi[j] - oi.oi[j - 1]; if (d > 0) { const w = d / 2 / LV.length; const g24 = h - j <= 24;
        for (const L of LV) { const lo = p[j] * (1 - 1 / L), up = p[j] * (1 + 1 / L);
          if (mn > lo) { const x = (ph - lo) / ph; if (x > 0 && x < 0.08) { out.d8[h] += w; if (x < 0.03) out.d3[h] += w; if (g24) { out.d8_24[h] += w; if (x < 0.03) out.d3_24[h] += w; } } }
          if (mx < up) { const x = (up - ph) / ph; if (x > 0 && x < 0.08) { out.u8[h] += w; if (x < 0.03) out.u3[h] += w; if (g24) { out.u8_24[h] += w; if (x < 0.03) out.u3_24[h] += w; } } } } }
      mn = Math.min(mn, p[j]); mx = Math.max(mx, p[j]); }
    for (const k of Object.keys(out)) out[k][h] /= oi.oi[h]; }
  return out; }
// Likidasyon seviyeleri (kullanıcı 05.12: "likidasyon fiyatlarıda yazsın"): liqMap ile aynı tahmin (açık pozisyon artışları × 10/25/50/100x,
// fiyatın zaten geçtiği seviyeler düşer). Son 'saat' saatte açılan pozisyonlar, fiyatın ±aralik içinde; %0.5'lik kovalarda toplanır.
// Dönüş: { fiyat, ust: [{fiyat, pct, usd}], alt: [...], ustUsd, altUsd } (en büyük 2 kova, fiyata göre sıralı)
export function liqSeviye(oi, saat = 168, aralik = 0.08, adet = 2) {
  const n = oi.t.length, h = n - 1; if (n < 30) return null; const p = oi.val.map((v, j) => v / oi.oi[j]); const ph = p[h]; const LV = [10, 25, 50, 100];
  const K = { ust: new Map(), alt: new Map() }; const ekle = (yan, fy, w) => { const k = Math.round(Math.log(fy / ph) / 0.005); const b = K[yan].get(k) || { w: 0, pw: 0 }; b.w += w; b.pw += fy * w; K[yan].set(k, b); };
  let mn = ph, mx = ph;
  for (let j = h - 1; j >= Math.max(1, h - saat); j--) { const d = oi.oi[j] - oi.oi[j - 1];
    if (d > 0) { const w = (d / 2 / LV.length) * p[j];
      for (const L of LV) { const lo = p[j] * (1 - 1 / L), up = p[j] * (1 + 1 / L);
        if (mn > lo && (ph - lo) / ph < aralik) ekle('alt', lo, w);
        if (mx < up && (up - ph) / ph < aralik) ekle('ust', up, w); } }
    mn = Math.min(mn, p[j]); mx = Math.max(mx, p[j]); }
  const liste = (m) => [...m.values()].sort((a, b) => b.w - a.w).slice(0, 2).map((b) => ({ fiyat: b.pw / b.w, pct: (b.pw / b.w / ph - 1) * 100, usd: b.w })).sort((a, b) => Math.abs(a.pct) - Math.abs(b.pct));
  const top = (m) => [...m.values()].reduce((x, b) => x + b.w, 0);
  // kilit seviyeler (kullanıcı 05.12, Coinglass ısı haritası gibi): en ağır 'adet' yığın, fiyata göre yukarıdan aşağı
  const kilit = (m) => [...m.values()].sort((a, b) => b.w - a.w).slice(0, adet).map((b) => ({ fiyat: b.pw / b.w, pct: (b.pw / b.w / ph - 1) * 100, usd: b.w })).sort((a, b) => b.fiyat - a.fiyat);
  return { fiyat: ph, ust: liste(K.ust), alt: liste(K.alt), ustUsd: top(K.ust), altUsd: top(K.alt), ustKilit: kilit(K.ust), altKilit: kilit(K.alt) };
}
export const idxAt = (ind, tf, closeT) => { const t = ind.k.t; let lo = 0, hi = t.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m] + MS[tf] <= closeT) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
export const SYS = ['tf', 'ax', 'st', 'wt', 'bx'];
// Avcı TrendFlex'i ve WaveTrend'i kullanmaz (kullanıcı 05.12); g.tf sadece test aracındaki TrendFlex kıyas satırı için
export const AVCI_SYS = ['ax', 'st', 'bx'];
export function triggers(ind) {
  const n = ind.k.c.length; const { wt1, wt2 } = ind.wt; const sd = ind.st.dir;
  const g = Object.fromEntries(SYS.map((s) => [s, new Int8Array(n)]));
  for (let i = 1; i < n; i++) {
    g.tf[i] = ind.tflex.signal[i] || 0; g.ax[i] = ind.apex.signal[i] || 0; g.bx[i] = ind.bx.signal[i] || 0;
    g.st[i] = sd[i] && sd[i - 1] && sd[i] !== sd[i - 1] ? sd[i] : 0;
    g.wt[i] = wt1[i] > wt2[i] && wt1[i - 1] <= wt2[i - 1] ? 1 : wt1[i] < wt2[i] && wt1[i - 1] >= wt2[i - 1] ? -1 : 0;
  }
  return g;
}
// Bollinger genişliği (20, 2) ve son 100 mumdaki yüzdeliği (sıkışma = düşük yüzdelik); ind üzerinde önbellek
export function bbw(ind) {
  if (ind._bbw) return ind._bbw; const c = ind.k.c, n = c.length; const w = new Float64Array(n).fill(NaN), pct = new Float64Array(n).fill(0.5);
  for (let i = 19; i < n; i++) { let s = 0, s2 = 0; for (let j = i - 19; j <= i; j++) { s += c[j]; s2 += c[j] * c[j]; } const m = s / 20; w[i] = (4 * Math.sqrt(Math.max(s2 / 20 - m * m, 0))) / m; }
  for (let i = 119; i < n; i++) { let b = 0; for (let j = i - 99; j < i; j++) if (w[j] < w[i]) b++; pct[i] = b / 99; }
  return (ind._bbw = { w, pct });
}
// 5 mumluk pivot tepe/dipler (stop havuzları için); ind üzerinde önbellek
export function pivots(ind) { if (ind._pv) return ind._pv; const { h, l } = ind.k; const n = h.length; const ph = new Uint8Array(n), pl = new Uint8Array(n);
  for (let i = 5; i < n - 5; i++) { let a = 1, b = 1; for (let j = i - 5; j <= i + 5; j++) { if (j === i) continue; if (h[j] >= h[i]) a = 0; if (l[j] <= l[i]) b = 0; } ph[i] = a; pl[i] = b; } return (ind._pv = { ph, pl }); }
// MFI (14): hacim ağırlıklı RSI
export function mfi(ind) { if (ind._mfi) return ind._mfi; const { h, l, c, v } = ind.k; const n = c.length; const m = new Float64Array(n).fill(50); const tp = c.map((x, j) => (h[j] + l[j] + x) / 3);
  for (let i = 15; i < n; i++) { let p = 0, q = 0; for (let j = i - 13; j <= i; j++) { const mf = tp[j] * v[j]; if (tp[j] > tp[j - 1]) p += mf; else if (tp[j] < tp[j - 1]) q += mf; } m[i] = q ? 100 - 100 / (1 + p / q) : 100; } return (ind._mfi = m); }
export const lb = (tf, saat) => Math.max(1, Math.round((saat * 3600e3) / MS[tf]));
export function ret(k, i, b) { return i - b >= 0 ? (k.c[i] / k.c[i - b] - 1) * 100 : 0; }
// Piyasa geneli RSI ısı haritası: HEAT[tf] = Map(mum zamanı → {n, ob, os, rs, rt}) (çağıran doldurur)
export function makroFeatures(f, ct, dir, MAKRO) {
  const fiyat = (x, T) => { const j = last(x.t, T); return j >= 0 ? x.c[j] : NaN; };
  for (const ad of ['nq', 'nvda', 'sox', 'dxy']) { const x = MAKRO[ad]; if (!x) continue; const j = last(x.t, ct); const taze = j >= 0 && ct - x.t[j] < 2 * 3600e3;
    const p = j >= 0 ? x.c[j] : NaN; const sg = ad === 'dxy' ? -1 : 1; // güçlü dolar kripto aleyhine
    for (const [nm, sa] of [['1s', 1], ['4s', 4], ['24s', 24]]) { const v = (p / fiyat(x, ct - sa * 3600e3) - 1) * 100; f[`makro_${ad}_${nm}`] = Number.isFinite(v) ? v * sg * dir : 0; }
    if (ad === 'nq') f.abd_piyasa_acik = taze ? 1 : 0; }
  // ETF vekili: son 24 saatlik dolar hacmi / 20 günlük ortalama, fiyat yönüyle
  for (const ad of ['ibit', 'etha']) { const x = MAKRO[ad]; if (!x) continue; const j = last(x.t, ct); if (j < 400) continue;
    let s24 = 0, s20 = 0; for (let n = j; n >= 0 && x.t[n] > ct - 864e5; n--) s24 += x.c[n] * x.v[n]; for (let n = j; n >= 0 && x.t[n] > ct - 28 * 864e5; n--) s20 += x.c[n] * x.v[n];
    const oran = s20 ? s24 / (s20 / 20) : 1; const yon = Math.sign(x.c[j] - fiyat(x, ct - 864e5)) || 0;
    f[`etf_${ad}_hacim`] = Math.log(oran + 1e-9); f[`etf_${ad}_akis`] = Math.log(oran + 1e-9) * yon * dir; }
}
// 5-8. gruplar: spot/vadeli akış, balina, açık pozisyon, fonlama, long/short oranları, likidasyon haritası
export function ekFeatures(f, tf, D, i, dir, ct, a) {
  const E = D._ek, k = D[tf].k; const H = 3600e3;
  const dl = (tb, v, j0, j1) => { let x = 0, y = 0; for (let j = j0; j <= j1; j++) { x += 2 * tb[j] - v[j]; y += v[j]; } return y ? x / y : 0; };
  f.fut_akis5 = dl(k.tbv, k.v, i - 4, i) * dir; f.fut_akis20 = dl(k.tbv, k.v, i - 19, i) * dir;
  const sp = E.sp[tf]; const sj = sp ? sp.ix.get(k.t[i]) : undefined; f.spot_var = sj != null && sj >= 60 ? 1 : 0;
  if (f.spot_var) { f.spot_akis5 = dl(sp.tbv, sp.v, sj - 4, sj) * dir; f.spot_akis20 = dl(sp.tbv, sp.v, sj - 19, sj) * dir; f.akis_fark = f.spot_akis20 - f.fut_akis20;
    let sq = 0, fq = 0; for (let j = 0; j < 20; j++) { sq += sp.qv[sj - j]; fq += k.qv[i - j]; } f.spot_pay = sq + fq ? sq / (sq + fq) : 0;
    const r = k.c[i] / sp.c[sj]; const sc = 10 ** Math.round(Math.log10(r)); f.prim = (r / sc - 1) * 1e4 * dir;
    const ts = (j) => (sp.n[j] ? sp.qv[j] / sp.n[j] : 0); let m = 0; for (let j = sj - 50; j < sj; j++) m += ts(j); m /= 50;
    const b = m ? Math.log((Math.max(ts(sj), ts(sj - 1), ts(sj - 2)) + 1e-9) / m) : 0; f.balina_islem = b; f.balina_yon = b > 0 ? b * f.spot_akis5 : 0; }
  const F = E.fu; f.vadeli_var = 0; if (!F) return;
  const oj = last(F.oi.t, ct - 3e5); if (oj < 25) return; f.vadeli_var = 1;
  const oi = F.oi.oi, pr = (j) => F.oi.val[j] / oi[j];
  f.oi_deg4 = (oi[oj] / oi[oj - 4] - 1) * 100; f.oi_deg24 = (oi[oj] / oi[oj - 24] - 1) * 100;
  f.oi_fiyat24 = f.oi_deg24 * Math.sign(pr(oj) - pr(oj - 24)) * dir;
  const tj = last(F.top.t, ct - 3e5), gj = last(F.glo.t, ct - 3e5);
  if (tj >= 24 && gj >= 0) { const lt = Math.log(F.top.r[tj]), lg = Math.log(F.glo.r[gj]); f.balina_ls = lt * dir; f.kalabalik_ls = lg * dir; f.balina_vs_kalabalik = (lt - lg) * dir; f.balina_ls_deg24 = (lt - Math.log(F.top.r[tj - 24])) * dir; }
  const kj = last(F.tk.t, ct - H); if (kj >= 4) { let b = 0, s = 0; for (let j = kj - 3; j <= kj; j++) { b += F.tk.buy[j]; s += F.tk.sell[j]; } f.vadeli_alis4s = s ? Math.log(b / s) * dir : 0; }
  const fj = last(F.fr.t, ct); if (fj >= 8) { f.fonlama = F.fr.r[fj] * 1e4 * dir; let s = 0; for (let j = fj - 8; j <= fj; j++) s += F.fr.r[j]; f.fonlama_ort = (s / 9) * 1e4 * dir; }
  const Q = E.liq; if (Q) { const up = dir === 1; f.likit_hedef3 = (up ? Q.u3 : Q.d3)[oj]; f.likit_risk3 = (up ? Q.d3 : Q.u3)[oj]; f.likit_hedef8 = (up ? Q.u8 : Q.d8)[oj]; f.likit_risk8 = (up ? Q.d8 : Q.u8)[oj];
    f.likit_miknatis = (f.likit_hedef8 - f.likit_risk8) / (f.likit_hedef8 + f.likit_risk8 + 1e-9);
    // 24 saatlik likidasyon haritası (kullanıcı 05.12: "setup işlemlerde 24 saatlik likidasyon haritasına bakılsın")
    // Süpürme (kullanıcı 05.12: "likidasyona yakın açılabilir"): işlemin ters tarafındaki yığın (LONG'da alttaki long likidasyonları)
    // son 4/8 saatte ne kadar eridi → fiyat o yığına inip likidasyonları aldı, şimdi işlem yönüne dönüyor
    { const R = up ? Q.d8 : Q.u8; for (const k of [4, 8]) if (oj - k >= 0) { const once = R[oj - k], simdi = R[oj]; f['likit_supurme' + k] = once > 0 ? Math.max(0, (once - simdi) / once) : 0; f['likit_supurme_mik' + k] = Math.max(0, once - simdi); } }
    f.likit_hedef3_24 = (up ? Q.u3_24 : Q.d3_24)[oj]; f.likit_risk3_24 = (up ? Q.d3_24 : Q.u3_24)[oj]; f.likit_hedef8_24 = (up ? Q.u8_24 : Q.d8_24)[oj]; f.likit_risk8_24 = (up ? Q.d8_24 : Q.u8_24)[oj]; }
}
export function avciFeatures(ctx, tf, D, i, dir, trg) {
  const { BTC, HEAT } = ctx;
  const ind = D[tf]; const k = ind.k; const c = k.c[i]; const a = ind.atr[i]; const ct = k.t[i] + MS[tf];
  const f = {};
  for (const v of votes(ind, i, 0, 'BTC')) if (v.name !== 'BTC') f['oy_' + v.name] = v.vote * dir;
  f.oy_toplam = Object.values(f).reduce((x, y) => x + y, 0);
  f.trend_kendi = trendOf(ind, i) * dir;
  UP[tf].forEach((u, n) => { const j = idxAt(D[u], u, ct); f['trend_ust' + (n + 1)] = j > 50 ? trendOf(D[u], j) * dir : 0; });
  const u2 = UP[tf][1]; const bj = idxAt(BTC[u2], u2, ct); f.btc_rejim = bj > 50 ? trendOf(BTC[u2], bj) * dir : 0;
  let cnt = 0; for (const sy of AVCI_SYS) { const x = [i, i - 1, i - 2].some((j) => trg[sy][j] === dir) ? 1 : 0; f['tetik_' + sy] = x; cnt += x; }
  f.tetik_sayi = cnt; f.tetik_ters = AVCI_SYS.reduce((x, sy) => x + ([i, i - 1, i - 2].some((j) => trg[sy][j] === -dir) ? 1 : 0), 0);
  f.rsi = ((ind.rsi[i] - 50) * dir) / 50; f.stoch = ((ind.stoch.k[i] - 50) * dir) / 50;
  f.macd_hist = ok(ind.macd.hist[i]) && a ? (ind.macd.hist[i] * dir) / a : 0;
  f.macd_ivme = ok(ind.macd.hist[i - 1]) && a ? ((ind.macd.hist[i] - ind.macd.hist[i - 1]) * dir) / a : 0;

  f.cci = ((ind.cci[i] || 0) * dir) / 200;
  f.ema50_uzak = a ? ((c - ind.ema50[i]) * dir) / a : 0; f.ema200_uzak = a && ok(ind.ema200[i]) ? ((c - ind.ema200[i]) * dir) / a : 0;
  f.volatilite = (a / c) * 100; f.hacim = ind.volSma[i] ? Math.log((k.v[i] + 1e-9) / ind.volSma[i]) : 0;
  f.alici = k.v[i] ? (k.tbv[i] / k.v[i] - 0.5) * dir : 0;
  f.getiri10 = a ? ((c - k.c[i - 10]) * dir) / a : 0; f.getiri50 = a ? ((c - k.c[i - 50]) * dir) / a : 0;
  const hh = Math.max(...k.h.slice(i - 49, i + 1)), ll = Math.min(...k.l.slice(i - 49, i + 1));
  f.aralik = hh > ll ? (dir === 1 ? (c - ll) / (hh - ll) : (hh - c) / (hh - ll)) : 0.5;
  f.mum = a ? ((c - k.o[i]) * dir) / a : 0;
  // avcı özellikleri: kırılım, sıkışma, hacim patlaması, mum yapısı
  const hi20 = Math.max(...k.h.slice(i - 20, i)), lo20 = Math.min(...k.l.slice(i - 20, i));
  f.kirilim20 = a ? (dir === 1 ? (c - hi20) / a : (lo20 - c) / a) : 0;
  f.kirilim50 = a ? (dir === 1 ? (c - Math.max(...k.h.slice(i - 50, i))) / a : (Math.min(...k.l.slice(i - 50, i)) - c) / a) : 0;
  const bw = bbw(ind); f.sikisma = bw.pct[i]; f.sikisma_cozulme = ok(bw.w[i - 3]) && bw.w[i - 3] ? bw.w[i] / bw.w[i - 3] : 1;
  f.hacim_patlama = ind.volSma[i] ? Math.log((Math.max(k.v[i], k.v[i - 1], k.v[i - 2]) + 1e-9) / ind.volSma[i]) : 0;
  f.alici3 = (() => { let tb = 0, vv = 0; for (let j = i - 2; j <= i; j++) { tb += k.tbv[j]; vv += k.v[j]; } return vv ? (tb / vv - 0.5) * dir : 0; })();
  f.fitil = a ? (dir === 1 ? (Math.min(k.o[i], c) - k.l[i]) / a : (k.h[i] - Math.max(k.o[i], c)) / a) : 0;
  let seri = 0; for (let j = i; j > i - 10 && (k.c[j] - k.o[j]) * dir > 0; j--) seri++; f.ardisik_mum = seri;
  f.rsi_egim = ok(ind.rsi[i - 3]) ? ((ind.rsi[i] - ind.rsi[i - 3]) * dir) / 10 : 0;
  // --- indikatörlerin ham değerleri (oyların yanında) ---
  f.cmf_deger = (ind.cmf[i] || 0) * dir; f.ewo_deger = a ? ((ind.ewo[i] || 0) * dir) / a : 0;
  f.obv_egim = ind.volSma[i] && ok(ind.obv[i - 10]) ? ((ind.obv[i] - ind.obv[i - 10]) * dir) / (ind.volSma[i] * 10) : 0;
  f.vwap_uzak = a && ok(ind.vwap[i]) ? ((c - ind.vwap[i]) * dir) / a : 0;
  { const sa = ind.ichi.spanA[i], sb = ind.ichi.spanB[i]; f.bulut_uzak = a && ok(sa) && ok(sb) ? (dir === 1 ? (c - Math.max(sa, sb)) / a : (Math.min(sa, sb) - c) / a) : 0; }
  f.ma50_uzak = a && ok(ind.mas[0][i]) ? ((c - ind.mas[0][i]) * dir) / a : 0; f.ma200_uzak = a && ok(ind.mas[3][i]) ? ((c - ind.mas[3][i]) * dir) / a : 0;
  f.rsi_ma_fark = ok(ind.rsiMa[i]) ? ((ind.rsi[i] - ind.rsiMa[i]) * dir) / 20 : 0; f.mom_deger = ((ind.mom[i] || 0) * dir) / 5;
  // --- aşırı alım / aşırı satım ---
  f.mfi = ((mfi(ind)[i] - 50) * dir) / 50;
  { let s = 0, s2 = 0; for (let j = i - 19; j <= i; j++) { s += k.c[j]; s2 += k.c[j] * k.c[j]; } const m = s / 20, sd = Math.sqrt(Math.max(s2 / 20 - m * m, 0)); f.bb_b = sd ? ((c - m) / (2 * sd)) * dir : 0; }
  f.rsi_asiri = ind.rsi[i] > 70 ? dir : ind.rsi[i] < 30 ? -dir : 0;
  UP[tf].forEach((u, n) => { const j = idxAt(D[u], u, ct); f['rsi_ust' + (n + 1)] = j > 50 ? ((D[u].rsi[j] - 50) * dir) / 50 : 0; });
  // RSI uyumsuzluğu: fiyat yeni dip (tepe) yapar, RSI yapamaz
  { let pl = i - 30, ph = i - 30; for (let j = i - 30; j <= i - 5; j++) { if (k.l[j] < k.l[pl]) pl = j; if (k.h[j] > k.h[ph]) ph = j; }
    let ln = i, hn = i; for (let j = i - 4; j <= i; j++) { if (k.l[j] < k.l[ln]) ln = j; if (k.h[j] > k.h[hn]) hn = j; }
    const bull = k.l[ln] < k.l[pl] && ind.rsi[ln] > ind.rsi[pl] ? 1 : 0, bear = k.h[hn] > k.h[ph] && ind.rsi[hn] < ind.rsi[ph] ? 1 : 0; f.rsi_uyumsuz = (bull - bear) * dir; }
  // --- BTC'ye karşı güç (BTC düşerken yükselen / BTC yükselirken düşen) ---
  { const bi = idxAt(BTC[tf], tf, ct); const bk = BTC[tf].k;
    for (const [nm, sa] of [['1s', 1], ['4s', 4], ['24s', 24]]) { const b = lb(tf, sa); const cr = ret(k, i, b), br = bi > b ? ret(bk, bi, b) : 0; f['btc_karsi_' + nm] = (cr - br) * dir; if (sa === 24) { f.btc_getiri24 = br * dir; f.btc_ters24 = Math.sign(cr) !== Math.sign(br) && Math.abs(br) > 1 ? Math.sign(cr) * dir : 0; } }
    if (bi > 101) { let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0; for (let j = 0; j < 100; j++) { const x = ret(bk, bi - j, 1), y = ret(k, i - j, 1); sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; }
      const cv = sxy / 100 - (sx / 100) * (sy / 100), vx = sxx / 100 - (sx / 100) ** 2, vy = syy / 100 - (sy / 100) ** 2; f.btc_beta = vx ? cv / vx : 1; f.btc_korelasyon = vx && vy ? cv / Math.sqrt(vx * vy) : 0; } }
  // --- piyasa geneli RSI ısı haritası ---
  { const hm = HEAT[tf] && HEAT[tf].get(k.t[i]); if (hm && hm.n >= 20) { const pr = hm.rs / hm.n; f.piyasa_isi = ((hm.ob - hm.os) / hm.n) * dir; f.piyasa_rsi = ((pr - 50) * dir) / 50;
    f.coin_vs_piyasa_rsi = ((ind.rsi[i] - pr) * dir) / 50; f.piyasa_getiri24 = (hm.rt / hm.n) * dir; f.coin_vs_piyasa24 = (ret(k, i, BARS24[tf]) - hm.rt / hm.n) * dir; } }
  // --- stop havuzları (pivot tepe/dip kümeleri) ve süpürme ---
  { const { ph, pl } = pivots(ind); let up = 0, dn = 0, nu = 99, nd = 99; for (let j = i - 100; j <= i - 6; j++) { if (ph[j] && k.h[j] > c && k.h[j] < c + 3 * a) { up++; nu = Math.min(nu, (k.h[j] - c) / a); } if (pl[j] && k.l[j] < c && k.l[j] > c - 3 * a) { dn++; nd = Math.min(nd, (c - k.l[j]) / a); } }
    f.havuz_hedef = dir === 1 ? up : dn; f.havuz_risk = dir === 1 ? dn : up; f.havuz_hedef_uzak = Math.min(dir === 1 ? nu : nd, 5); f.havuz_risk_uzak = Math.min(dir === 1 ? nd : nu, 5);
    f.supurme = dir === 1 ? (k.l[i] < lo20 && c > lo20 ? 1 : 0) : (k.h[i] > hi20 && c < hi20 ? 1 : 0); }
  if (ctx.EK) { ekFeatures(f, tf, D, i, dir, ct, a); makroFeatures(f, ct, dir, ctx.MAKRO); }
  return f;
}
// Gradient boosting modeli ile olasılık (model: {p0, trees}, ağaç düğümü {j, t, l, r} ya da yaprak {v})
const node = (nd, x) => (nd.l ? (x[nd.j] <= nd.t ? node(nd.l, x) : node(nd.r, x)) : nd.v);
export function predict(m, x) { let s = m.p0; for (const t of m.trees) s += node(t, x); return 1 / (1 + Math.exp(-s)); }
export const vector = (f, FEAT) => Float32Array.from(FEAT.map((x) => (ok(f[x]) ? f[x] : 0)));
// ---- Ajanlar masası (kullanıcı 05.12): avcının setupını uzman ajanlar oylar; +1 onay, -1 red, 0 çekimser ----
// f: avciFeatures çıktısı (yönle düzeltilmiş: pozitif = sinyal lehine). stopPct: stop mesafesi %. haber: canlıda haber radarı (testte yok)
const sg = (x, e) => (x > e ? 1 : x < -e ? -1 : 0);
const oy = (s) => (s >= 1 ? 1 : s <= -1 ? -1 : 0);
export const AJANLAR = ['trend', 'makro', 'balina', 'likidasyon', 'hacim', 'setup', 'teknik'];
export const SETUP_KOD = { dip: 1, geri_cekilme: 2, kirilim: 3, kovalama: 4 };
// 🎯 Setup ajanı (kullanıcı 05.12): avcının bulduğu fırsatın hangi klasik setup olduğunu tanır
//  - dip: dipten dönüş (SHORT'ta tepeden dönüş): aşırılık (RSI/MFI/Bollinger dışı) + dönüş izi (likidite süpürmesi, RSI uyumsuzluğu, uzun fitil, dönüş mumu)
//  - geri_cekilme: trend içi dönüş: üst zaman dilimi trendi lehte, fiyat EMA50'ye geri çekilmiş, momentum yeniden sinyal yönüne dönüyor
//  - kirilim: yükseliş (SHORT'ta düşüş) kırılımı: 20/50 mumluk tepe kırılır, hacim patlar, sıkışma çözülür
//  - kovalama: fiyat ortalamadan çok uzaklaşmış ve sinyal yönünde aşırı alım/satımda → geç kalınmış hareket (kullanıcı 05.12: bunu da bulup masaya getirir, red değil)
export function setupTipi(f) {
  const v = (k) => (Number.isFinite(f[k]) ? f[k] : 0);
  const asiri = v('rsi') < -0.3 || v('bb_b') < -0.8 || v('mfi') < -0.4;
  const iz = [v('supurme') > 0 && 'likidite süpürmesi', v('rsi_uyumsuz') > 0 && 'RSI uyumsuzluğu', v('fitil') > 0.6 && 'uzun dönüş fitili', v('mum') > 0.3 && 'dönüş mumu'].filter(Boolean);
  if (v('trend_kendi') <= 0 && asiri && iz.length >= 2) return { tip: 'dip', nedenler: ['aşırılık bölgesi (RSI/MFI/Bollinger)', ...iz] };
  const ustLehte = v('trend_ust2') > 0 && v('trend_ust1') >= 0;
  const geriCekildi = Math.abs(v('ema50_uzak')) < 1.5 && (v('stoch') < 0 || v('rsi') < 0.15);
  const donuyor = v('macd_ivme') > 0 || v('mum') > 0.3;
  if (ustLehte && geriCekildi && donuyor) return { tip: 'geri_cekilme', nedenler: ['üst trend lehte', "EMA50'ye geri çekilme", 'momentum dönüyor'] };
  const kir = v('kirilim20') > 0 || v('kirilim50') > 0;
  if (kir && v('hacim_patlama') > 0.3 && v('trend_ust1') >= 0) return { tip: 'kirilim', nedenler: [v('kirilim50') > 0 ? '50 mumluk kırılım' : '20 mumluk kırılım', 'hacim patlaması', ...(v('sikisma_cozulme') > 1.15 ? ['sıkışmadan çıkış'] : [])] };
  if (v('ema50_uzak') > 4 && v('rsi') > 0.4) return { tip: 'kovalama', kovalama: true, nedenler: ['fiyat ortalamadan çok uzak, güçlü momentum (geç kalınmış hareket)'] };
  return { tip: null, nedenler: [] };
}
// 💧 Likidasyon ajanı (kullanıcı 05.12): işlemde hangi likidasyon durumu var, kendisi seçer; red vermez (fiyat likidasyona gitmeyebilir)
//  giris: işlemin ters tarafındaki yığın son 4 saatte en az %30 eridi (fiyat oraya inip likidasyonları aldı, şimdi dönüyor)
//  hedef: işlem yönündeki yığın ağır (±%8 mıknatıs > 0.2) · ikisi: ikisi birden
//  Onay (son 30 gün testi): 15dk/1sa'te hedef ya da ikisi (sadece giriş orada kazandırmadı), 4sa'te üçü de
export function likidasyonDurum(f, tf) {
  if (f.likit_miknatis == null) return { oy: 0, durum: null };
  const giris = (f.likit_supurme4 ?? 0) >= 0.3 && (f.likit_supurme_mik4 ?? 0) > 0, hedef = f.likit_miknatis > 0.2;
  const durum = giris && hedef ? 'ikisi' : giris ? 'giris' : hedef ? 'hedef' : null;
  const onay = durum === 'ikisi' || durum === 'hedef' || (durum === 'giris' && tf === '4h');
  return { oy: onay ? 1 : 0, durum, supurme: f.likit_supurme4 ?? 0 };
}
// 📊 Teknik ajan (kullanıcı 05.12: "tradingview ajanı, her şey elinin altında"): TradingView teknik derecelendirmesi gibi
// sinyaldeki tüm göstergelerin oylarının ortalaması (-1..+1, yönle düzeltilmiş): >0.5 güçlü al, >0.1 al, <-0.1 sat, <-0.5 güçlü sat
export const TEKNIK_ESIK = 0.2; // test 05.12: 15dk'da masa + teknik red değil → +0.18R (masa tek başına +0.05R)
export function teknikPuan(f) { const k = Object.keys(f).filter((x) => x.startsWith('oy_') && x !== 'oy_toplam'); return k.length ? k.reduce((t, x) => t + (Number.isFinite(f[x]) ? f[x] : 0), 0) / k.length : 0; }
export function ajanMasasi(f, stopPct, haber = null, tf = null) {
  const v = (k) => (Number.isFinite(f[k]) ? f[k] : 0);
  const o = {};
  // 📈 Trend: kendi + iki üst zaman dilimi trendi
  o.trend = oy(v('trend_kendi') + v('trend_ust1') + v('trend_ust2'));
  // 🌍 BTC ve makro: BTC'nin üst zaman dilimi trendi, Nasdaq vadeli 4s, IBIT ETF akışı
  o.makro = oy(v('btc_rejim') + sg(v('makro_nq_4s'), 0.3) + sg(v('etf_ibit_akis'), 0.2));
  // 🐋 Balina: spot agresif akış, büyük işlem yönü, büyük oyuncu–kalabalık farkı (varsa)
  o.balina = oy(sg(v('spot_akis20'), 0.05) + sg(v('balina_yon'), 0.02) + (f.balina_vs_kalabalik != null ? sg(v('balina_vs_kalabalik'), 0.2) : 0));
  // 💧 Likidasyon mıknatısı (vadeli verisi yoksa çekimser)
  const lk = likidasyonDurum(f, tf); o.likidasyon = lk.oy;
  // 🔊 Hacim: hacim patlaması + alıcı baskısı, OBV eğimi, CMF
  o.hacim = oy((v('hacim_patlama') > 0.3 ? sg(v('alici3'), 0.03) : 0) + sg(v('obv_egim'), 0.05) + sg(v('cmf_deger'), 0.05));
  const st = setupTipi(f); o.setup = st.tip ? 1 : 0; // işlem ajanı: dört tipten biri varsa onay, red yok
  const tk = teknikPuan(f); o.teknik = tk > TEKNIK_ESIK ? 1 : tk < -TEKNIK_ESIK ? -1 : 0;
  const veto = [];
  // 🛡️ Risk: stop çok geniş, iki zaman diliminde birden sinyal yönünde aşırılık (RSI), fonlama sinyal yönünde aşırı
  if (stopPct > 6) veto.push('risk: stop çok geniş');
  else if (v('rsi_asiri') === 1 && v('rsi_ust1') > 0.4) veto.push('risk: iki zaman diliminde aşırı alım/satım');
  else if (f.fonlama != null && v('fonlama') > 3) veto.push('risk: fonlama sinyal yönünde aşırı');
  // 📰 Haber: coine özel sert olumsuz/olumlu haber sinyalin tersindeyse
  if (haber && haber.ters) veto.push('haber: ' + haber.ters);
  const onay = AJANLAR.filter((k) => o[k] === 1).length, red = AJANLAR.filter((k) => o[k] === -1).length;
  return { o, onay, red, veto, setup: st, likidasyon: lk, teknik: tk };
}
