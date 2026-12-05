import * as I from './indicators.js';
import { config, UPPER_TF, TF_MS } from './config.js';
import { featuresOf, SKOR_AGIRLIK } from './skor.js';
import { ssl } from './ssl.js';
import { trendflex } from './trendflex.js';
import { apex } from './apex.js';
import { bxtrender } from './bxtrender.js';
import { srPlan } from './levels.js';

const ok = Number.isFinite;
const sgn = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

// Bir mum serisi için tüm indikatörleri hesaplar
export function compute(k) {
  const { t, h, l, c, v } = k;
  return {
    k,
    ema9: I.ema(c, 9),
    ema21: I.ema(c, 21),
    ema50: I.ema(c, 50),
    ema200: I.ema(c, 200),
    sma50: I.sma(c, 50),
    sma200: I.sma(c, 200),
    rsi: I.rsi(c, 14),
    stoch: I.stochRsi(c),
    macd: I.macd(c),
    atr: I.atr(h, l, c, 14),
    st: I.supertrend(h, l, c, 10, 3),
    ssl: ssl(k), // 2. sinyal sistemi: SSL Hybrid Advanced Buy/Sell (03.12 kapatıldı; skordaki SSL kalemi için hesaplanıyor)
    bx: bxtrender(k), // 2. ana sinyal (04.12): B-Xtrender yeşil/kırmızı nokta
    apex: apex(k), // kapalı sinyal (03.12 akşam): MyTeci Apex Buy/Sell
    tflex: trendflex(k, config.tflexSens), // ana sinyal (03.12): kullanıcının TrendFlex_Algo BUY/SELL etiketi
    obv: I.obv(c, v),
    cci: I.cci(h, l, c, 20),
    cmf: I.cmf(h, l, c, v, 20),
    ewo: I.ewo(c),
    mom: I.momentum(c, 10),
    vwap: I.vwap(t, h, l, c, v),
    volSma: I.sma(v, 20),
    ichi: I.ichimoku(h, l, c),
    wt: I.waveTrend(h, l, c),
    qqe: I.qqeMod(c),
    dyna: I.dynaRange(k.o, h, l, c),
    // Kullanıcının MultiSmaEmaBb_RRB ayarı: MA50 (sarı), EMA50 (mavi), EMA200 (beyaz), MA200 (kırmızı)
    mas: [I.sma(c, 50), I.ema(c, 50), I.ema(c, 200), I.sma(c, 200)],
    rsiMa: I.sma(I.rsi(c, 14), 14), // RSI'nin hareketli ortalaması (TradingView RSI göstergesindeki mor çizgi)
  };
}

// Trend: fiyat/EMA50, EMA50/EMA200 (yoksa EMA21/EMA50) ve Supertrend oylaması
export function trendOf(ind, i = ind.k.c.length - 1) {
  const c = ind.k.c[i];
  let s = 0;
  if (ok(ind.ema50[i])) s += c > ind.ema50[i] ? 1 : -1;
  if (ok(ind.ema200[i])) s += ind.ema50[i] > ind.ema200[i] ? 1 : -1;
  else if (ok(ind.ema21[i]) && ok(ind.ema50[i])) s += ind.ema21[i] > ind.ema50[i] ? 1 : -1;
  s += ind.st.dir[i] || 0;
  return s >= 2 ? 1 : s <= -2 ? -1 : 0;
}

// Fiyatın Ichimoku bulutuna göre konumu: 1 üstünde, -1 altında, 0 içinde
function cloudPos(ind, i) {
  const a = ind.ichi.spanA[i];
  const b = ind.ichi.spanB[i];
  const c = ind.k.c[i];
  if (!ok(a) || !ok(b)) return 0;
  return c > Math.max(a, b) ? 1 : c < Math.min(a, b) ? -1 : 0;
}

// Her indikatörün sade Türkçe anlamı ve kategorisi (sadece mesaj için)
export const IND_GROUP = {
  RSI: 'mom', StochRSI: 'mom', MACD: 'mom', Momentum: 'mom', CCI: 'mom', WaveTrend: 'mom', 'QQE MOD': 'mom', DynaRange: 'mom',
  EMA50: 'trend', MA50: 'trend', EMA200: 'trend', MA200: 'trend', Supertrend: 'trend', Ichimoku: 'trend', VWAP: 'trend', EWO: 'trend',
  OBV: 'flow', CMF: 'flow', Hacim: 'flow',
};
// Fiyat tek bir ortalamaya göre: üstünde AL (1), altında SAT (−1), kararsızsa NÖTR (0).
// Kararsız (kullanıcının grafiği, WLFI 01.12 14:45–17:00): fiyat ortalamanın 0.2 ATR yakınında, ya da son 10 mumda
// ortalamanın içinden en az 2 kez geçip gelmiş ve ondan hâlâ 1 ATR'den az uzakta (çizgilerin arasında yatay gidiyor).
export const MA_LINES = [['EMA50', 'ema50'], ['MA50', 'sma50'], ['EMA200', 'ema200'], ['MA200', 'sma200']];
export function maVote(ind, i, key) {
  const m = ind[key]; const c = ind.k.c; const a = ind.atr[i] || 0;
  if (!ok(m[i])) return { vote: 0, pct: NaN };
  const d = c[i] - m[i];
  const pct = (d / m[i]) * 100;
  if (Math.abs(d) <= 0.2 * a) return { vote: 0, pct };
  let crosses = 0;
  for (let j = Math.max(1, i - 9); j <= i; j++) if (ok(m[j - 1]) && sgn(c[j] - m[j]) !== sgn(c[j - 1] - m[j - 1])) crosses++;
  return { vote: crosses >= 2 && Math.abs(d) < a ? 0 : sgn(d), pct };
}

export function describe(ind, i, btcTrend, benchName) {
  const { k } = ind;
  const c = k.c[i];
  const r = ind.rsi[i];
  const sk = ind.stoch.k[i]; const sd = ind.stoch.d[i];
  const h = ind.macd.hist[i]; const hp = ind.macd.hist[i - 1];
  const cci = ind.cci[i]; const cmf = ind.cmf[i];
  const w1 = ind.wt.wt1[i]; const w2 = ind.wt.wt2[i];
  const obvEma = I.ema(ind.obv.slice(0, i + 1), 20)[i];
  const vr = ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 0;
  const maTxt = (name, key) => {
    const { vote, pct } = maVote(ind, i, key);
    if (!ok(pct)) return 'Veri yetersiz';
    return vote === 1 ? `Fiyat ${name} üstünde → AL` : vote === -1 ? `Fiyat ${name} altında → SAT` : `Fiyat ${name} etrafında gidip geliyor, kararsız → nötr`;
  };
  const d = {
    RSI: r >= 70 ? 'Aşırı alım, düzeltme gelebilir' : r >= 55 ? 'Alıcılar güçlü' : r > 45 ? 'Kararsız bölge' : r > 30 ? 'Satıcılar güçlü' : 'Aşırı satım, tepki gelebilir',
    StochRSI: sk >= 80 ? (sk > sd ? 'Tepede, hâlâ yukarı (yorulma riski)' : 'Tepeden aşağı dönüyor') : sk <= 20 ? (sk > sd ? 'Dipten dönüyor' : 'Dipte, hâlâ aşağı (dönüş bekleniyor)') : sk > sd ? 'Yukarı dönüyor' : 'Aşağı dönüyor',
    MACD: h > 0 ? (h > hp ? 'Yükseliş ivmesi güçleniyor' : 'Yükseliş ivmesi zayıflıyor') : (h < hp ? 'Düşüş ivmesi güçleniyor' : 'Düşüş ivmesi zayıflıyor'),
    ...Object.fromEntries(MA_LINES.map(([name, key]) => [name, maTxt(name, key)])),
    Supertrend: ind.st.dir[i] === 1 ? 'Trend yukarı, destek çizgisi altta' : 'Trend aşağı, direnç çizgisi üstte',
    OBV: ind.obv[i] > obvEma ? 'Hacim alımı destekliyor' : 'Hacim satışı destekliyor',
    CCI: cci > 100 ? 'Güçlü yükseliş' : cci > 50 ? 'Yükseliş' : cci < -100 ? 'Güçlü düşüş' : cci < -50 ? 'Düşüş' : 'Kararsız',
    CMF: cmf > 0.05 ? 'Para girişi var' : cmf < -0.05 ? 'Para çıkışı var' : 'Para akışı dengeli',
    EWO: ind.ewo[i] > 0 ? 'Yükseliş dalgasında' : 'Düşüş dalgasında',
    Momentum: ind.mom[i] > 0 ? 'Fiyat 10 mum öncesinin üstünde' : 'Fiyat 10 mum öncesinin altında',
    VWAP: c > ind.vwap[i] ? 'Günlük ortalamanın üstünde, alıcılar kontrolde' : 'Günlük ortalamanın altında, satıcılar kontrolde',
    Hacim: vr >= 1.2 ? (k.c[i] >= k.o[i] ? 'Yüksek hacimli yeşil mum' : 'Yüksek hacimli kırmızı mum') : vr < 0.7 ? 'Hacim düşük, onay yok' : 'Hacim normal, onay yok',
    Ichimoku: ['Bulutun altında, düşüş bölgesi', 'Bulutun içinde, kararsız bölge', 'Bulutun üstünde, yükseliş bölgesi'][cloudPos(ind, i) + 1],
    // Grafikteki gibi: yeşil yuvarlak = LONG, kırmızı yuvarlak = SHORT
    WaveTrend: (() => {
      const d = wtDot(ind, i);
      if (!d.dir) return 'Yuvarlak yok';
      const when = d.barsAgo === 0 ? 'bu mumda' : `${d.barsAgo} mum önce`;
      const zone = w1 >= 60 ? ' · aşırı alım bölgesi' : w1 <= -60 ? ' · aşırı satım bölgesi' : '';
      return `${d.dir === 1 ? 'Yeşil yuvarlak (LONG)' : 'Kırmızı yuvarlak (SHORT)'} · ${when}${zone}`;
    })(),
    'QQE MOD': ind.qqe.bar[i] === 1 ? 'Mavi · alım baskısı onaylı' : ind.qqe.bar[i] === -1 ? 'Pembe · satış baskısı onaylı' : 'Gri · net sinyal yok',
    DynaRange: ind.dyna[i] >= 0
      ? (ind.dyna[i] >= ind.dyna[i - 1] ? 'Yeşil · yükseliş momentumu güçleniyor' : 'Açık yeşil · yükseliş momentumu zayıflıyor')
      : (ind.dyna[i] <= ind.dyna[i - 1] ? 'Kırmızı · düşüş momentumu güçleniyor' : 'Açık kırmızı · düşüş momentumu zayıflıyor'),
  };
  if (benchName) d[benchName] = btcTrend === 1 ? `${benchName} yükselişte, piyasa destekliyor` : btcTrend === -1 ? `${benchName} düşüşte, piyasa baskılıyor` : `${benchName} yatay, piyasa nötr`;
  return d;
}

// WaveTrend son yuvarlağı (WT1/WT2 kesişimi): yeşil = LONG (1), kırmızı = SHORT (-1). { dir, barsAgo, level }
export function wtDot(ind, i) {
  const { wt1, wt2 } = ind.wt;
  for (let j = i; j > 0 && j > i - 300; j--) {
    if (!ok(wt1[j]) || !ok(wt2[j - 1])) break;
    // gap: kesişim mumunda WT1 ile WT2 arasındaki açıklık (1 puanlık "yapışık" kesişimler zayıf)
    if (wt1[j] > wt2[j] && wt1[j - 1] <= wt2[j - 1]) return { dir: 1, barsAgo: i - j, level: wt1[j], gap: wt1[j] - wt2[j] };
    if (wt1[j] < wt2[j] && wt1[j - 1] >= wt2[j - 1]) return { dir: -1, barsAgo: i - j, level: wt1[j], gap: wt2[j] - wt1[j] };
  }
  return { dir: 0, barsAgo: -1, level: NaN, gap: 0 };
}

// Fiyatın EMA/MA'lara göre konumu: { above, total }
export function maPos(ind, i) {
  const vals = ind.mas.map((m) => m[i]).filter(ok);
  return { above: vals.filter((v) => ind.k.c[i] > v).length, total: vals.length };
}

// Her indikatör için AL(1) / SAT(-1) / NÖTR(0)
export function votes(ind, i, btcTrend, benchName = 'BTC') {
  const { k } = ind;
  const c = k.c[i];
  const obvEma = I.ema(ind.obv.slice(0, i + 1), 20)[i];
  const volRatio = ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : NaN;
  const candle = sgn(k.c[i] - k.o[i]);
  const v = (cond) => cond;
  const list = [
    ['RSI', ind.rsi[i], v(ind.rsi[i] >= 55 ? 1 : ind.rsi[i] <= 45 ? -1 : 0), (x) => x.toFixed(1)],
    ['StochRSI', ind.stoch.k[i], v(ind.stoch.k[i] > ind.stoch.d[i] ? 1 : ind.stoch.k[i] < ind.stoch.d[i] ? -1 : 0), (x) => x.toFixed(0)],
    ['MACD', ind.macd.hist[i], v(sgn(ind.macd.hist[i])), () => (ind.macd.hist[i] > 0 ? '+' : '-')],
    // EMA50, MA50, EMA200, MA200 ayrı ayrı: fiyat üstündeyse AL, altındaysa SAT, çok yakınındaysa nötr
    ...MA_LINES.map(([name, key]) => { const m = maVote(ind, i, key); return [name, m.pct, m.vote, (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`]; }),
    ['Supertrend', null, ind.st.dir[i] || 0, () => (ind.st.dir[i] === 1 ? 'yukarı' : 'aşağı')],
    ['OBV', null, ok(obvEma) ? sgn(ind.obv[i] - obvEma) : 0, () => (ind.obv[i] > obvEma ? '>EMA20' : '<EMA20')],
    ['CCI', ind.cci[i], ind.cci[i] > 50 ? 1 : ind.cci[i] < -50 ? -1 : 0, (x) => x.toFixed(0)],
    ['CMF', ind.cmf[i], ind.cmf[i] > 0.05 ? 1 : ind.cmf[i] < -0.05 ? -1 : 0, (x) => x.toFixed(2)],
    ['EWO', ind.ewo[i], sgn(ind.ewo[i]), (x) => x.toFixed(2)],
    ['Momentum', ind.mom[i], sgn(ind.mom[i]), (x) => (x > 0 ? '+' : '') + ((x / c) * 100).toFixed(2) + '%'],
    ['VWAP', ind.vwap[i], sgn(c - ind.vwap[i]), () => (c > ind.vwap[i] ? 'üstünde' : 'altında')],
    ['Hacim', volRatio, volRatio >= 1.2 ? candle : 0, (x) => x.toFixed(1) + 'x'],
    ['Ichimoku', null, cloudPos(ind, i), () => ['bulut altı', 'bulut içi', 'bulut üstü'][cloudPos(ind, i) + 1]],
    // WaveTrend kaldırıldı (kullanıcı 05.12: "wave trend artık kullanılmayacak")
    ['QQE MOD', ind.qqe.val[i], ind.qqe.bar[i], (x) => (ind.qqe.bar[i] === 1 ? 'mavi' : ind.qqe.bar[i] === -1 ? 'pembe' : 'gri') + ' ' + x.toFixed(0)],
    ['DynaRange', ind.dyna[i], sgn(ind.dyna[i]), (x) => ((x / c) * 100).toFixed(2) + '%'],
  ];
  if (benchName) list.push([benchName, null, btcTrend, () => (btcTrend === 1 ? 'yükseliş' : btcTrend === -1 ? 'düşüş' : 'yatay')]);
  return list.map(([name, val, vote, fmt]) => ({
    name,
    vote: ok(vote) ? vote : 0,
    text: val === null || ok(val) ? fmt(val) : '-',
  }));
}

// Son kapanmış mumlarda taze tetik olayı arar
/**
 * Çoklu momentum onayı (kullanıcının grafikteki kurulumu): RSI, StochRSI, MACD, DynaRange, QQE MOD ve WaveTrend
 * son 3 mum içinde aynı yöne "dönüş" yapmış ve son mumda hepsi o yöne bakıyor; mum yön yönünde ve hacimli
 * (Supertrend şartı yok, geç kaldığı için). Dönen: { names: [onaylayan göstergeler], aligned } veya null.
 */
// Mesajlar için momentum durumu: çekirdek 4'lüden hangileri onayladı, QQE MOD / DynaRange rengi yön yönünde mi
export const CORE = ['WaveTrend', 'RSI', 'StochRSI', 'MACD'];
export function momentumStatus(ind, i, dir) {
  const c = confluenceAt(ind, i, dir, 0, true);
  if (!c) return null;
  // core: çekirdek göstergelerden son 3 mumda gerçekten yön yönüne DÖNENLER (sadece durumu değil, taze onay)
  const core = CORE.filter((n) => c.names.includes(n));
  return { core, fresh: c.names, late: c.late };
}

export function confluenceAt(ind, i, dir, minFresh = config.confluenceMin, statusOnly = false) {
  if (i < 5) return null;
  const up = dir === 1;
  const cross = (a, b, j) => (up ? a[j] > b[j] && a[j - 1] <= b[j - 1] : a[j] < b[j] && a[j - 1] >= b[j - 1]);
  const turn = (a, j) => (up ? a[j] > a[j - 1] && a[j - 1] <= a[j - 2] : a[j] < a[j - 1] && a[j - 1] >= a[j - 2]);
  const sideOk = (x) => (up ? x : -x) > 0;
  const W = [i, i - 1, i - 2];
  const { macd, stoch, wt, qqe, dyna, rsi, rsiMa } = ind;
  const checks = [
    ['RSI', W.some((j) => cross(rsi, rsiMa, j) || (up ? rsi[j] > 50 && rsi[j - 1] <= 50 : rsi[j] < 50 && rsi[j - 1] >= 50)), sideOk(rsi[i] - rsiMa[i])],
    ['StochRSI', W.some((j) => cross(stoch.k, stoch.d, j)) && (up ? stoch.k[i] < 85 : stoch.k[i] > 15), sideOk(stoch.k[i] - stoch.d[i])],
    ['MACD', W.some((j) => cross(macd.line, macd.signal, j) || turn(macd.hist, j)), sideOk(macd.hist[i] - macd.hist[i - 1])],
    ['DynaRange', W.some((j) => turn(dyna, j) || (up ? dyna[j] > 0 && dyna[j - 1] <= 0 : dyna[j] < 0 && dyna[j - 1] >= 0)), sideOk(dyna[i] - dyna[i - 1])],
    ['QQE MOD', W.some((j) => turn(qqe.val, j) || (qqe.bar[j] === dir && qqe.bar[j - 1] !== dir)), sideOk(qqe.val[i] - qqe.val[i - 1])],
    // Yeşil/kırmızı yuvarlak son 6 mumda çıkmış olmalı (önce yuvarlak, ardından diğer göstergelerin onayı)
    ['WaveTrend', (() => { const d = wtDot(ind, i); return d.dir === dir && d.barsAgo <= 5; })(), sideOk(wt.wt1[i] - wt.wt2[i])],
  ];
  const fresh = checks.filter(([, f, a]) => f && a).map(([n]) => n);
  const aligned = checks.filter(([, , a]) => a).length;
  // Çekirdek 4'lü (kullanıcının kurulumu): WaveTrend yuvarlağı + RSI + StochRSI + MACD birlikte AL/SAT.
  // QQE MOD ve DynaRange genelde bunlardan sonra gelir; çekirdek tamamsa onları beklemeden sinyal verilir.
  const core = CORE.every((n) => fresh.includes(n));
  // Geç gelen onaylar: renk olarak (QQE MOD mavi/pembe çubuk, DynaRange yeşil/kırmızı) yön yönünde mi
  // qqeBar: 1 mavi, -1 pembe, 0 gri/boşluk (nötr) · dynaSide: 1 yeşil, -1 kırmızı, 0 nötr
  const late = { qqe: qqe.bar[i] === dir, dyna: up ? dyna[i] > 0 : dyna[i] < 0, qqeBar: qqe.bar[i] || 0, dynaSide: sgn(dyna[i]) || 0 };
  if (statusOnly) return { names: fresh, aligned, core, late, alignedNames: checks.filter(([, , a]) => a).map(([n]) => n) };
  const k = ind.k;
  // Mum rengi şartı da varsayılan kapalı (kullanıcı: "sinyal onay olunca zamanında gelsin"); CONFLUENCE_CANDLE=true ile açılır
  const candleOk = !config.confluenceCandle || (up ? k.c[i] > k.o[i] : k.c[i] < k.o[i]);
  const volOk = ind.volSma[i - 1] > 0 && k.v[i] >= config.confluenceVolMult * ind.volSma[i - 1];
  // Supertrend'e bakılmaz: Supertrend al-sat'ı geç verir, momentum göstergeleri dönüşü daha erken yakalar
  if (!candleOk || !volOk) return null;
  if (core || (fresh.length >= minFresh && aligned >= minFresh + 1)) return { names: fresh, aligned, core, late };
  return null;
}

/**
 * Mesajdaki "Sinyali Ne Tetikledi?" için: çekirdek göstergelerin TAM olarak ne yaptığı ve hangi mumda.
 * Dönen: [{ name, t (mum açılış zamanı), text }] — sadece gerçekten olan olaylar.
 */
export function coreEvents(ind, i, dir) {
  const up = dir === 1;
  const { macd, stoch, rsi, rsiMa } = ind;
  const t = ind.k.t;
  const crossUp = (a, b, j) => (up ? a[j] > b[j] && a[j - 1] <= b[j - 1] : a[j] < b[j] && a[j - 1] >= b[j - 1]);
  const out = [];
  const W = [i, i - 1, i - 2].filter((j) => j > 2);
  const dot = wtDot(ind, i);
  if (dot.dir === dir && dot.barsAgo <= 5) {
    out.push({ name: 'WaveTrend', t: t[i - dot.barsAgo], text: `WaveTrend ${up ? 'yeşil' : 'kırmızı'} yuvarlak (seviye ${dot.level.toFixed(0)})` });
  }
  for (const j of W) {
    if (crossUp(rsi, rsiMa, j)) { out.push({ name: 'RSI', t: t[j], text: `RSI ortalamasını ${up ? 'yukarı' : 'aşağı'} kesti (${rsi[j - 1].toFixed(0)} → ${rsi[j].toFixed(0)})` }); break; }
    if (up ? rsi[j] > 50 && rsi[j - 1] <= 50 : rsi[j] < 50 && rsi[j - 1] >= 50) { out.push({ name: 'RSI', t: t[j], text: `RSI 50'yi ${up ? 'yukarı' : 'aşağı'} geçti (${rsi[j].toFixed(0)})` }); break; }
  }
  for (const j of W) {
    if (crossUp(stoch.k, stoch.d, j)) { out.push({ name: 'StochRSI', t: t[j], text: `StochRSI K, D'yi ${up ? 'yukarı' : 'aşağı'} kesti (K ${stoch.k[j].toFixed(0)})` }); break; }
  }
  for (const j of W) {
    if (crossUp(macd.line, macd.signal, j)) { out.push({ name: 'MACD', t: t[j], text: `MACD çizgisi sinyal çizgisini ${up ? 'yukarı' : 'aşağı'} kesti` }); break; }
    const turned = up ? macd.hist[j] > macd.hist[j - 1] && macd.hist[j - 1] <= macd.hist[j - 2] : macd.hist[j] < macd.hist[j - 1] && macd.hist[j - 1] >= macd.hist[j - 2];
    if (turned) { out.push({ name: 'MACD', t: t[j], text: `MACD histogramı ${up ? 'yukarı' : 'aşağı'} döndü` }); break; }
  }
  return CORE.map((n) => out.find((e) => e.name === n)).filter(Boolean);
}

// Pump onayı: son 3 mumdaki en güçlü çoklu onay (kaç gösterge aynı yöne döndü)
export function confirmCount(ind, i, dir) {
  let best = [];
  for (let j = i - 2; j <= i; j++) {
    const c = confluenceAt(ind, j, dir, 0);
    if (c && c.names.length > best.length) best = c.names;
  }
  return best.filter((n) => n !== 'WaveTrend'); // WaveTrend kullanılmaz (kullanıcı 05.12)
}

export function triggerAt(ind, i, dir) {
  const out = [];
  const conf = confluenceAt(ind, i, dir);
  if (conf) out.push(`Çoklu onay: ${conf.names.join(', ')}`);
  const st = ind.st.dir;
  if (st[i] === dir && st[i - 1] === -dir) out.push('Supertrend dönüşü');
  const h = ind.macd.hist;
  if (sgn(h[i]) === dir && sgn(h[i - 1]) !== dir) out.push('MACD kesişimi');
  const e = sgn(ind.ema9[i] - ind.ema21[i]);
  const ep = sgn(ind.ema9[i - 1] - ind.ema21[i - 1]);
  if (e === dir && ep !== dir) out.push('EMA9/21 kesişimi');
  const { k: K, d: D } = ind.stoch;
  if (dir === 1 && K[i - 1] <= D[i - 1] && K[i] > D[i] && K[i - 1] < 25) out.push('StochRSI dipten dönüş');
  if (dir === -1 && K[i - 1] >= D[i - 1] && K[i] < D[i] && K[i - 1] > 75) out.push('StochRSI tepeden dönüş');
  const c = ind.k.c;
  if (dir === 1 && c[i - 1] < ind.vwap[i - 1] && c[i] > ind.vwap[i] && ind.k.v[i] > ind.volSma[i]) out.push('Hacimli VWAP kırılımı');
  if (dir === -1 && c[i - 1] > ind.vwap[i - 1] && c[i] < ind.vwap[i] && ind.k.v[i] > ind.volSma[i]) out.push('Hacimli VWAP kırılımı');
  if (cloudPos(ind, i) === dir && cloudPos(ind, i - 1) !== dir) out.push(dir === 1 ? 'Ichimoku bulut üstüne çıkış' : 'Ichimoku bulut altına iniş');
  const w1 = ind.wt.wt1; const w2 = ind.wt.wt2;
  // WaveTrend yuvarlakları: yeşil = LONG, kırmızı = SHORT (aşırı bölgedeyse dip/tepe dönüşü olarak yazılır)
  if (dir === 1 && w1[i - 1] <= w2[i - 1] && w1[i] > w2[i]) out.push(w2[i] < -53 ? 'WaveTrend dipten kesişim' : 'WaveTrend yeşil yuvarlak');
  if (dir === -1 && w1[i - 1] >= w2[i - 1] && w1[i] < w2[i]) out.push(w2[i] > 53 ? 'WaveTrend tepeden kesişim' : 'WaveTrend kırmızı yuvarlak');
  if (ind.qqe.bar[i] === dir && ind.qqe.bar[i - 1] !== dir) out.push(dir === 1 ? 'QQE MOD maviye döndü' : 'QQE MOD pembeye döndü');
  // Ani hareket: ortalamanın N katı hacimle son X mumun zirvesi/dibi kırıldı (borsa kapalıyken gelen hareketler dahil)
  const L = config.breakoutLookback;
  if (i > L && ind.volSma[i - 1] > 0 && ind.k.v[i] >= config.breakoutVolMult * ind.volSma[i - 1]) {
    const prevHigh = Math.max(...ind.k.h.slice(i - L, i));
    const prevLow = Math.min(...ind.k.l.slice(i - L, i));
    const ratio = (ind.k.v[i] / ind.volSma[i - 1]).toFixed(1);
    if (dir === 1 && c[i] > prevHigh) out.push(`Hacimli kırılım (${L} mum zirvesi, ${ratio}x hacim)`);
    if (dir === -1 && c[i] < prevLow) out.push(`Hacimli kırılım (${L} mum dibi, ${ratio}x hacim)`);
  }
  return out;
}

/**
 * Bir sembol + giriş zaman dilimi için sinyal adayı üretir (vadeli verileri olmadan ön puan).
 * inds: { '15m': ind, '1h': ind, '4h': ind, '1d': ind }, btc: aynı yapıda BTC
 */
export function evaluate(symbol, tf, inds, bench, opts = {}) {
  const { benchName = bench ? 'BTC' : null, inverse = false, isBench = false, group = 'KRIPTO' } = opts;
  const ind = inds[tf];
  const n = ind.k.c.length;
  if (n < 210) return null;
  const last = n - 1;
  const btcTrend = bench ? trendOf(bench[tf]) * (inverse ? -1 : 1) : 0;

  // Tetik son N kapanmış mumda (en yenisi öncelikli). forced: erken pump/dump sinyali (tetik ve filtreler atlanır, seviyeler ignition.js'den gelir)
  const forced = opts.forced || null;
  let trig = forced ? { i: last, dir: forced.dir, names: forced.names } : null;
  const now = opts.now ?? Date.now();
  // src: 'st' = 1. sistem (Supertrend), 'ssl' = 2. sistem (SSL Hybrid Advanced). İkisi aynı akış, sadece tetik farklı (kullanıcı 02.12)
  const src = opts.src || 'st';
  // 'tf' = TrendFlex_Algo (03.12 kullanıcı: 'sadece trendflex ana sinyal, diğerlerini kapat, baraj koyma')
  const stMain = !forced && (src === 'ssl' || src === 'tf' || src === 'ax' || src === 'bx' || src === 'av' || config.signalSource === 'st') && config.stMainTfs.includes(tf);
  for (let back = 0; back < config.triggerLookback && !trig; back++) {
    const i = last - back;
    // Bayat sinyal gönderme: tetik mumu en fazla maxSignalAgeMin dakika önce kapanmış olmalı
    // (ör. BTC 4sa: 03:00 mumundaki onay 14:30'da gönderilmişti)
    if (ind.k.t[i] + TF_MS[tf] < now - config.maxSignalAgeMin * 60e3) break;
    // Ana sinyal Supertrend: tetik sadece bu mumdaki AL/SAT dönüşü (WaveTrend filtreleri uygulanmaz)
    // Supertrend/SSL al-sat sadece yeni kapanan mumda gönderilir: mum 5 dk'dan önce kapandıysa bayat sayılır (kullanıcı 02.12: zamanında gelsin)
    if (stMain && ind.k.t[i] + TF_MS[tf] < now - 5 * 60e3) break;
    // 'av' = General AVCI (kullanıcı 05.12, 2. ana sinyal): tetik src/avci-canli.js taramasından gelir (opts.avci: mum, yön, olasılık, kademe)
    if (stMain && src === 'av') {
      const a = opts.avci;
      if (a && a.i === i) { trig = { i, dir: a.dir, names: [a.kaynak === 'ssl' ? `SSL Hybrid ${a.dir === 1 ? 'AL' : 'SAT'} · AVCI seçti` : `General AVCI ${a.dir === 1 ? 'AL' : 'SAT'}`], stMain: true, avci: a }; break; }
      continue;
    }
    if (stMain && src === 'tf') {
      const sg = ind.tflex.signal[i];
      if (sg) { trig = { i, dir: sg, names: [`TrendFlex ${sg === 1 ? 'AL' : 'SAT'}`], stMain: true, tflex: true }; break; }
      continue;
    }
    // 'ax' = 2. ana sinyal MyTeci Apex Buy/Sell (kullanıcı 03.12 akşam: WaveTrend yerine, TrendFlex ile aynı şekilde, barajsız)
    // 'bx' = 2. ana sinyal B-Xtrender @Puppytherapy yeşil/kırmızı nokta (kullanıcı 04.12, barajsız)
    if (stMain && src === 'bx') {
      const sg = ind.bx.signal[i];
      if (sg) { trig = { i, dir: sg, names: [`B-Xtrender ${sg === 1 ? 'yeşil' : 'kırmızı'} nokta`], stMain: true, bx: true }; break; }
      continue;
    }
    if (stMain && src === 'ax') {
      const sg = ind.apex.signal[i];
      if (sg) { trig = { i, dir: sg, names: [`MyTeci Apex ${sg === 1 ? 'AL' : 'SAT'}`], stMain: true, apex: true }; break; }
      continue;
    }
    if (stMain && src === 'ssl') {
      const sg = ind.ssl.signal[i];
      if (sg) { trig = { i, dir: sg, names: [`SSL Hybrid ${sg === 1 ? 'AL' : 'SAT'}`], stMain: true, ssl: true }; break; }
      continue;
    }
    if (stMain) {
      const sd = ind.st.dir;
      if (sd[i] && sd[i - 1] === -sd[i]) { trig = { i, dir: sd[i], names: [`Supertrend ${sd[i] === 1 ? 'AL' : 'SAT'} dönüşü`], supertrend: true, stMain: true }; break; }
      continue;
    }
    // Yuvarlak modu: tetik sadece bu mumda çıkan yeşil/kırmızı WaveTrend yuvarlağı
    if (config.dotOnly) {
      const d = wtDot(ind, i);
      if (d.dir && d.barsAgo === 0) { trig = { i, dir: d.dir, names: [`WaveTrend ${d.dir === 1 ? 'yeşil' : 'kırmızı'} yuvarlak`], dot: true }; break; }
      continue;
    }
    // Supertrend AL/SAT dönüşü önceliklidir: yön doğrudan dönüş yönüdür
    const st = ind.st.dir;
    const stNames = st[i] && st[i - 1] === -st[i] ? triggerAt(ind, i, st[i]) : null;
    // Sadece çekirdek modunda Supertrend dönüşü ancak aynı mumda çoklu onay da varsa tetik olur
    if (stNames && (!config.coreOnly || stNames.some((t) => t.startsWith('Çoklu onay')))) {
      trig = { i, dir: st[i], names: stNames, supertrend: true };
      break;
    }
    // Çoklu momentum onayı da önceliklidir (yön: onayın yönü)
    const cd = confluenceAt(ind, i, 1) ? 1 : confluenceAt(ind, i, -1) ? -1 : 0;
    if (cd) { trig = { i, dir: cd, names: triggerAt(ind, i, cd), confluence: true }; break; }
    if (config.coreOnly) continue; // tek başına MACD/EMA/VWAP vb. tetikler kullanılmaz
    const preVotes = votes(ind, i, btcTrend, benchName);
    const buy = preVotes.filter((x) => x.vote === 1).length;
    const sell = preVotes.filter((x) => x.vote === -1).length;
    const dir = buy > sell ? 1 : sell > buy ? -1 : 0;
    if (!dir) continue;
    const t = triggerAt(ind, i, dir);
    if (t.length) trig = { i, dir, names: t };
  }
  if (!trig) return null;
  const { dir } = trig;
  // WaveTrend kuralı: son yuvarlak sinyal yönünde olmalı (yeşil → sadece LONG, kırmızı → sadece SHORT)
  const dot = wtDot(ind, last);
  if (!forced && !trig.stMain && config.wtFilter && dot.dir !== dir) return null; // pump sinyalinde 5dk yuvarlağa fast.js bakar

  const v = votes(ind, last, btcTrend, benchName);
  const agree = v.filter((x) => x.vote === dir).length;
  const oppose = v.filter((x) => x.vote === -dir).length;

  const trends = Object.fromEntries(Object.entries(inds).map(([k2, x]) => [k2, x ? trendOf(x) : 0]));
  const entryTrend = trends[tf];
  const uppers = UPPER_TF[tf].map((u) => ({ tf: u, trend: trends[u] }));
  // Güçlü çoklu onay (6 göstergeden ≥5'i döndü) trend dönüşünün başı olabilir (ör. ETH 01.12 05:00):
  // üst trendlerden en fazla biri tersse sinyal elenmez, mesajda "dönüş" uyarısı çıkar.
  // 6/6 tam onay (WaveTrend yuvarlağı + RSI, StochRSI, MACD, DynaRange, QQE MOD hepsi birden): trend ne olursa olsun
  // sinyal gider (ör. ETH 30.11 23:30, tüm trendler düşüşteyken dipten dönüş).
  const conf = trig.names.some((t) => t.startsWith('Çoklu onay')) ? confluenceAt(ind, trig.i, dir) : null;
  // çekirdek 4/4 (WaveTrend + RSI + StochRSI + MACD) ya da yuvarlak modu: ikisi de puan/trend barajına takılmaz
  const fullConf = !!conf?.core || !!trig.dot || !!trig.stMain; // Supertrend ana sinyali de yuvarlak gibi trend/puan barajından muaf (işlem skoru ≥50 ayrıca aranır)
  // Sadece çekirdek onaylı sinyaller (kullanıcının yöntemi). Tek başına MACD/EMA/Supertrend vb. tetikler gönderilmez
  // (ör. ZEC 01.12 14:00: çekirdek onay 13:30'daydı, 14:00'teki geç MACD kesişimi ayrı sinyal olarak gitmişti).
  if (!forced && config.coreOnly && !fullConf) return null;
  // Zayıf (yapışık) WaveTrend kesişimi: ETH 01.12 16:00 tipi yanlış sinyal
  if (!forced && !trig.stMain && config.wtMinGap > 0 && dot.gap < config.wtMinGap) return null;
  const strongConf = fullConf || (conf?.names.length || 0) >= 5;
  const against = uppers.filter((u) => u.trend === -dir).length;
  const reversal = strongConf && against > 0 && (fullConf || against <= 1);
  if (!forced && config.strictTrend && against > 0 && !reversal) return null;

  // ---- Puanlama (vadeli verileri hariç en fazla 85) ----
  const parts = {};
  parts.consensus = Math.max(0, ((agree - oppose) / v.length) * 35 * 1.6); // ~%62 net uyum → tam puan
  parts.consensus = Math.min(35, parts.consensus);
  parts.entryTrend = entryTrend === dir ? 10 : entryTrend === 0 ? 4 : 0;
  // Üst trendler toplam 30 puan (4sa için tek üst trend 1gün → o tek başına 30)
  parts.upper = (uppers.reduce((s, u) => s + (u.trend === dir ? 15 : u.trend === 0 ? 5 : 0), 0) * 2) / uppers.length;
  const volRatio = ind.volSma[last] > 0 ? ind.k.v[last] / ind.volSma[last] : 0;
  parts.volume = volRatio >= 1.2 ? 5 : volRatio >= 0.9 ? 2 : 0;
  parts.btc = isBench ? 5 : !bench ? 3 : btcTrend === dir ? 5 : btcTrend === 0 ? 2 : 0;
  const takerBuy = ind.k.v[last] > 0 ? ind.k.tbv[last] / ind.k.v[last] : 0.5;
  parts.taker = (dir === 1 ? takerBuy : 1 - takerBuy) >= 0.52 ? 5 : (dir === 1 ? takerBuy : 1 - takerBuy) >= 0.48 ? 2 : 0;

  // Aşırı alım/satım cezası
  const r = ind.rsi[last];
  let penalty = 0;
  if ((dir === 1 && r > 78) || (dir === -1 && r < 22)) penalty += 10;

  // Kovalamama kontrolü: fiyat tetik kapanışından 1 ATR'den fazla gittiyse atla
  const a = ind.atr[last];
  const entry = ind.k.livePrice;
  if (!forced && (entry - ind.k.c[trig.i]) * dir > a) return null;

  // ---- Seviyeler ----
  const look = 10;
  const sliceL = ind.k.l.slice(n - look);
  const sliceH = ind.k.h.slice(n - look);
  const swing = dir === 1 ? Math.min(...sliceL) - 0.2 * a : Math.max(...sliceH) + 0.2 * a;
  let dist = Math.abs(entry - swing);
  dist = Math.min(Math.max(dist, config.slAtrMin * a), config.slAtrMax * a);
  let sl = entry - dir * dist;
  let tps = config.tpR.map((R) => entry + dir * dist * R);
  // Gerçek destek/direnç planı (kullanıcı 02.12): stop arkadaki güçlü bölgenin ötesi, TP'ler öndeki bölgeler (src/levels.js).
  // Uygun bölge yoksa yukarıdaki eski plan (son 10 mum + 1/2/3R) kalır.
  let lv = null;
  if (!forced) {
    const p = srPlan(inds, tf, now, dir, entry, a);
    if (p.sl != null) { sl = p.sl; tps = p.tps; dist = Math.abs(entry - sl); lv = { slLabel: p.slLabel, tpLabels: p.tpLabels, pull: p.pull, warn: p.warn }; }
  }
  const stopPct = (dist / entry) * 100;
  // Supertrend ve SSL al-sat hiçbir filtreyle kesilmez, kullanıcı 02.12: "normal al-sat gelsin, sakın kesme"
  if (!forced && !trig.stMain && stopPct > config.maxStopPct) return null;
  let leverage = Math.max(1, Math.min(config.maxLeverage, Math.floor(config.maxMarginLossPct / stopPct)));
  if (reversal) leverage = Math.max(1, Math.floor(leverage / 2)); // trend dönüşü denemesi → kaldıraç yarıya

  return {
    symbol, group, benchName, tf, dir, trigger: trig.names, triggerBarTime: ind.k.t[trig.i], supertrend: !!trig.supertrend, stMain: !!trig.stMain, src: trig.avci ? 'av' : trig.ssl ? 'ssl' : trig.tflex ? 'tf' : trig.apex ? 'ax' : trig.bx ? 'bx' : undefined,
    confluence: trig.names.some((t) => t.startsWith('Çoklu onay')), strongConf, fullConf, reversal, dotSig: !!trig.dot, wtDot: dot, confLate: conf?.late || null,
    avci: trig.avci || null,
    mstat: momentumStatus(ind, trig.i, dir), // mesajdaki onay satırları (tetik mumuna göre, tetik bölümüyle tutarlı)
    // "Sinyali Ne Tetikledi?" için gerçek olaylar ve sinyal mumu
    events: coreEvents(ind, trig.i, dir),
    sigBar: { t: ind.k.t[trig.i], chg: ((ind.k.c[trig.i] - ind.k.o[trig.i]) / ind.k.o[trig.i]) * 100, vol: ind.volSma[trig.i - 1] > 0 ? ind.k.v[trig.i] / ind.volSma[trig.i - 1] : 0 },
    kind: forced ? forced.kind : 'signal', pump: forced || null,
    entry, sl, tps, stopPct, leverage, atr: a, lv,
    votes: v, agree, oppose, desc: describe(ind, last, btcTrend, benchName),
    trends, entryTrend, uppers,
    volRatio, takerBuy, rsi: r,
    candleDir: sgn(ind.k.c[last] - ind.k.o[last]),
    priceChg4: ((ind.k.c[last] - ind.k.c[last - 4]) / ind.k.c[last - 4]) * 100, // OI değişimiyle aynı pencere
    parts, penalty,
    score: 0, // finalize() ile hesaplanır
    // TrendFlex (kullanıcı 03.12): güven skoru = mesajdaki BÜTÜN indikatörler, eşit ağırlık (lehte tam, nötr yarım, aleyhte 0)
    trade: trig.tflex || trig.apex || trig.bx || trig.avci ? voteScore(v, dir) : tradeScore(ind, trig.i, dir, { btcTrend, benchName, uppers, entryTrend }),
  };
}

// Bütün indikatörlerin oyları eşit ağırlıkla: her biri 100/n puan. parts mesajdaki "Skor detayı" için.
export function voteScore(vs, dir) {
  const w = 100 / vs.length; const parts = {}; let total = 0;
  for (const x of vs) { const r = x.vote * dir; const pts = r > 0 ? w : r === 0 ? w / 2 : 0; parts[x.name] = { pts, max: w, v: r }; total += pts; }
  return { total: Math.round(total), parts, equal: true };
}

/**
 * İşlem skoru (0-100): BÜTÜN göstergeler + üst zaman dilimi trendleri + BTC yönü; ağırlıklar geçmiş testten
 * (tools/indikator-test.mjs → tools/skor-agirlik.mjs, 02.12, ~62 bin yuvarlak, 15dk/1sa/4sa). Ağırlıklar: src/skor-agirlik.json.
 * Görülmemiş dönemde 1sa: skor 80+ → %62 kazanma, +0.40R · 0-29 → %40, -0.27R. 4sa: 80+ → %59, +0.27R · 0-29 → %39, -0.25R.
 * Gösterge lehteyse tam puan, nötrse yarım, aleyhteyse 0. Başka göstergelerle aynı bilgiyi taşıyanlar 0 ağırlık aldı.
 */
export function tradeScore(ind, i, dir, ctx = {}) {
  const { btcTrend = 0, benchName = null, uppers = [], entryTrend = 0 } = ctx;
  const f = {};
  for (const v of votes(ind, i, btcTrend, benchName)) f[v.name === benchName ? 'BTC' : v.name] = v.vote * dir;
  uppers.forEach((u, n) => { f[`Üst${n + 1} trend (${u.tf})`] = (u.trend || 0) * dir; });
  f['Kendi trendi'] = (entryTrend || 0) * dir;
  const ms = momentumStatus(ind, i, dir);
  const d = wtDot(ind, i);
  const taker = ind.k.v[i] > 0 ? ind.k.tbv[i] / ind.k.v[i] : 0.5;
  const x = featuresOf({ f, core: ms?.core.length ?? 0, gap: d.dir === dir ? d.gap : 0,
    vol: ind.volSma[i] > 0 ? ind.k.v[i] / ind.volSma[i] : 1, takerD: dir === 1 ? taker : 1 - taker,
    ssl: ind.ssl ? (ind.ssl.baseline[i] === dir && ind.ssl.ssl1[i] === dir && ind.ssl.ssl2[i] === dir ? 1 : ind.ssl.baseline[i] === -dir ? -1 : 0) : 0 });
  const parts = {};
  let total = 0;
  for (const [k, max] of Object.entries(SKOR_AGIRLIK)) {
    const pts = (max * (x[k] + 1)) / 2;
    parts[k] = { pts, max, v: x[k] };
    total += pts;
  }
  return { total: Math.round(total), parts };
}

// Vadeli verileri (funding, OI, L/S) ekleyip nihai puanı hesaplar
export function finalize(sig, ex) {
  const { dir } = sig;
  sig.extras = ex;
  const p = sig.parts;
  if (ex && ex.funding !== null) {
    // Kalabalık tarafın tersine olmak avantaj; aşırı funding'de kalabalığa katılma
    p.funding = dir === 1 ? (ex.funding <= 0.0001 ? 5 : ex.funding <= 0.0005 ? 3 : 0) : (ex.funding >= 0.0001 ? 5 : ex.funding >= -0.0003 ? 3 : 0);
  } else p.funding = 2;
  if (ex && ex.oiChangePct !== null) p.oi = ex.oiChangePct > 0.5 ? 5 : ex.oiChangePct > -0.5 ? 2 : 0;
  else p.oi = 2;
  const sum = Object.values(p).reduce((s, x) => s + x, 0) - sig.penalty;
  sig.score = Math.round(Math.max(0, Math.min(100, sum)));
  return sig;
}

// İşlem skoru sınırı (MIN_TRADE_SCORE). BTC/ETH kanalına sınır uygulanmaz (kullanıcı 02.12): düşük skorlu
// BTC/ETH sinyalleri de gider, mesajda ⚠️ ZAYIF / ⛔ ÇOK ZAYIF etiketiyle.
export const SCORE_FREE = new Set(['BTCUSDT', 'ETHUSDT']);
export const scoreOk = (s) => SCORE_FREE.has(s.symbol) || (s.trade?.total ?? 100) >= config.minTradeScore;
// SSL Hybrid barajı: BTC/ETH dahil herkese (kullanıcı 03.12 'btc-eth içinde ssl skoru 50 yap'); pump sinyallerinde BTC/ETH muafiyeti sürüyor
export const sslScoreOk = (s) => (s.trade?.total ?? 100) >= config.minTradeScore;
