// General AVCI — canlı tarama (kullanıcı 05.12: "2. ana sinyal olarak devreye al, TrendFlex sinyal formatıyla başlasın").
// Her mum kapanışında 152 coinin her birini iki yönde puanlar (src/avci.js ile testtekiyle aynı özellikler, src/avci-model.json modeli),
// en iyi %5'lik (4sa'te %2) setupları kademeli olarak verir: %1 ÇOK GÜÇLÜ · %1-2 GÜÇLÜ · %2-5 NORMAL.
// Modelde: indikatörler, kırılım/sıkışma/hacim, RSI ısı haritası, BTC'ye karşı güç, stop havuzları, spot/vadeli akış ve balina işlemleri,
// makro radar (Nasdaq vadeli, Nvidia, SOX, DXY) ve ETF (IBIT/ETHA). Sadece 30 günlük geçmişi olan vadeli verileri (büyük oyuncu L/S,
// açık pozisyon, likidasyon haritası, fonlama) ve haber radarı henüz modele giremedi → sinyal mesajında bilgi/uyarı olarak gösterilir.
import fs from 'node:fs';
import { avciFeatures, vector, predict, triggers, ret, liqMap, liqSeviye, ajanMasasi, setupTipi, BARS24, MS } from './avci.js';
import { haberRadar, haberCoin, duygu, turkce, sonDakikaOzet } from './haber.js';
import { get, pool } from './binance.js';

const MODEL = JSON.parse(fs.readFileSync(new URL('./avci-model.json', import.meta.url), 'utf8'));
// Avcı geniş havuz bulur, ajanlar masası eler (kullanıcı 05.12: "avcı daha çok setup bulsun, masanın önüne koysun")
export const AV_TIER_MAX = { '15m': 10, '1h': 10, '4h': 5 };
// 🧩 İşlem ajanı (kullanıcı 05.12): avcıyla birlikte tüm coinleri tarar, avcının havuzu dışındaki setupları da masaya getirir.
// Getirdiği tipler testten (masa + teknik ajan, tüm geçmiş): kaliteyi koruyup sinyal sayısını artıranlar
//  15dk (kullanıcı 05.12: '15dk önemli, onları da al'): dört tip de · dip/tepe +0.16R, kovalama +0.18R, kırılım +0.10R, trend içi +0.07R · 1sa: dip/tepe (+0.13R), trend içi (+0.13R), kovalama (+0.13R)
//  1sa ve 4sa (kullanıcı 05.12: 'evet, hepsini al'): dört tip de masaya gelir
export const ISLEM_GETIR = { '15m': ['dip', 'geri_cekilme', 'kirilim', 'kovalama'], '1h': ['dip', 'geri_cekilme', 'kirilim', 'kovalama'], '4h': ['dip', 'geri_cekilme', 'kirilim', 'kovalama'] };
// SSL Hybrid (kullanıcı 05.12: "SSL'in en iyi buy/sell sinyallerini bulsunlar, sinyal olarak getirsinler"): her SSL Buy/Sell aday,
// avcı + masa en iyilerini seçer. Test (gerçek destek/direnç stop+TP, görülmemiş veri): SSL tek başına 15dk −0.09R / 1sa −0.05R / 4sa −0.07R;
//  15dk avcı en iyi %5 → günde ~81, kazanan %54, +0.35R, 5/6 dönem · 1sa avcı %20 + masa → günde ~13, +0.13R, 4/5 · 4sa avcı %20 + masa + teknik → günde ~5, +0.10R, 3/5
export const SSL_HAVUZ = { '15m': 5, '1h': 20, '4h': 20 };
export const SSL_KURAL = { '15m': "SSL Hybrid sinyali + avcının en iyi %5'i", '1h': "SSL Hybrid sinyali + avcının en iyi %20'si + 5 ajandan ≥3 onay, vetosuz", '4h': "SSL Hybrid sinyali + avcının en iyi %20'si + 5 ajandan ≥3 onay + teknik red değil, vetosuz" };
export const AV_COOL = { '15m': 16, '1h': 8, '4h': 6 }; // aynı coin/yönde yeni avcı sinyali için beklenecek mum (testteki gibi)
const ok = Number.isFinite;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = { 'User-Agent': 'Mozilla/5.0' };

// Makro radar: Yahoo Finance 1 saatlik, son 45 gün (ETF 28 günlük ortalaması ve 24s değişimler için yeter)
const MAKRO_SEMBOL = { nq: 'NQ=F', nvda: 'NVDA', sox: '^SOX', dxy: 'DX-Y.NYB', ibit: 'IBIT', etha: 'ETHA' };
async function makroCanli() {
  const M = {}; const now = Math.floor(Date.now() / 1000);
  for (const [ad, sy] of Object.entries(MAKRO_SEMBOL)) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sy)}?interval=1h&period1=${now - 45 * 86400}&period2=${now}&includePrePost=true`, { headers: UA });
      const j = (await r.json()).chart.result[0]; const q = j.indicators.quote[0]; const x = { t: [], c: [], v: [] };
      j.timestamp.forEach((t, n) => { if (ok(q.close[n]) && t * 1000 + 3600e3 <= Date.now()) { x.t.push(t * 1000 + 3600e3); x.c.push(q.close[n]); x.v.push(q.volume[n] || 0); } });
      if (x.t.length) M[ad] = x;
    } catch (e) { console.log(`avcı makro ${ad}: ${e.message}`); }
  }
  return M;
}
// Spot mumlar (agresif alıcı hacmi, işlem sayısı): Binance'in herkese açık veri sunucusu
const spotName = (s) => s.replace(/^1000+(?=[A-Z])/, '').replace(/^1M/, '');
async function spotCanli(symbol, tf) {
  try {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${spotName(symbol)}&interval=${tf}&limit=120`, { headers: UA });
    if (!r.ok) return null; const a = (await r.json()).filter((x) => x[6] < Date.now()); if (a.length < 70) return null;
    const x = { t: a.map((r) => r[0]), c: a.map((r) => +r[4]), v: a.map((r) => +r[5]), qv: a.map((r) => +r[7]), n: a.map((r) => +r[8]), tbv: a.map((r) => +r[9]) };
    x.ix = new Map(x.t.map((t, j) => [t, j])); return x;
  } catch { return null; }
}

// Vadeli verileri (kullanıcı 05.12: "bunların hepsine bakılacak"): açık pozisyon geçmişi (→ likidasyon haritası), büyük oyuncu ve
// kalabalık long/short oranı, agresif alım/satım, fonlama. Sadece avcının seçtiği adaylar için, sırayla (Binance'i yormamak için)
async function vadeliCanli(symbol) {
  try {
    const g = (p, q) => get(p, { symbol, ...q });
    const oi = await g('/futures/data/openInterestHist', { period: '1h', limit: 200 });
    const top = await g('/futures/data/topLongShortPositionRatio', { period: '1h', limit: 30 });
    const glo = await g('/futures/data/globalLongShortAccountRatio', { period: '1h', limit: 30 });
    const tk = await g('/futures/data/takerlongshortRatio', { period: '1h', limit: 10 });
    const fr = await g('/fapi/v1/fundingRate', { limit: 20 });
    if (!Array.isArray(oi) || oi.length < 30) return null;
    const fu = { oi: { t: oi.map((x) => x.timestamp), oi: oi.map((x) => +x.sumOpenInterest), val: oi.map((x) => +x.sumOpenInterestValue) },
      top: { t: (top || []).map((x) => x.timestamp), r: (top || []).map((x) => +x.longShortRatio) }, glo: { t: (glo || []).map((x) => x.timestamp), r: (glo || []).map((x) => +x.longShortRatio) },
      tk: { t: (tk || []).map((x) => x.timestamp), buy: (tk || []).map((x) => +x.buyVol), sell: (tk || []).map((x) => +x.sellVol) },
      fr: { t: (fr || []).map((x) => x.fundingTime), r: (fr || []).map((x) => +x.fundingRate) } };
    return { fu, liq: liqMap(fu.oi) };
  } catch (e) { console.log(`avcı vadeli ${symbol}: ${e.message}`); return null; }
}

// Tarama: inds = Map(sembol → {15m,1h,4h,1d hesaplanmış göstergeler}), btc = BTC göstergeleri. Dönüş: [{symbol, tf, i, dir, p, q}]
export async function avciTara(inds, btc, pool, now = Date.now()) {
  const out = [];
  const tfs = Object.keys(MODEL.tf).filter((tf) => { const k = btc[tf]?.k; return k && k.t[k.t.length - 1] + MS[tf] >= now - 5 * 60e3; });
  if (!tfs.length) return out;
  const MAKRO = await makroCanli();
  for (const tf of tfs) {
    const m = MODEL.tf[tf]; const T = btc[tf].k.t[btc[tf].k.t.length - 1];
    // Piyasa geneli RSI ısı haritası bu mum için (tüm coinlerin son kapanan mumu)
    const e = { n: 0, ob: 0, os: 0, rs: 0, rt: 0 };
    for (const D of inds.values()) { const ind = D[tf]; const i = ind.k.t.length - 1; if (ind.k.t[i] !== T || !ok(ind.rsi[i])) continue; e.n++; e.ob += ind.rsi[i] > 70; e.os += ind.rsi[i] < 30; e.rs += ind.rsi[i]; e.rt += ret(ind.k, i, BARS24[tf]); }
    const ctx = { BTC: btc, HEAT: { [tf]: new Map([[T, e]]) }, MAKRO, EK: true };
    const syms = [...inds.keys()].filter((s) => { const k = inds.get(s)[tf].k; return k.t[k.t.length - 1] === T && k.c.length >= 300; });
    let n = 0;
    await pool(syms, 3, async (s) => {
      const D = inds.get(s); const ind = D[tf]; const i = ind.k.t.length - 1;
      const sp = await spotCanli(s, tf); await sleep(100);
      const DD = { ...D, _ek: { sp: sp ? { [tf]: sp } : {}, fu: null, liq: null } }; // göstergelere dokunmadan (evaluate tüm anahtarları dolaşır)
      const trg = triggers(ind); let best = null, ek = null, sl = null; const sslDir = ind.ssl?.signal[i] || 0;
      for (const dir of [1, -1]) {
        const f = avciFeatures(ctx, tf, DD, i, dir, trg); const p = predict(m, vector(f, m.feat));
        const q = p >= m.th[1] ? 1 : p >= m.th[2] ? 2 : p >= m.th[5] ? 5 : m.th[10] && p >= m.th[10] ? 10 : m.th[20] && p >= m.th[20] ? 20 : 100;
        if (dir === sslDir && q <= SSL_HAVUZ[tf]) sl = { symbol: s, tf, i, dir, p, q, f, kaynak: 'ssl' };
        if (q <= AV_TIER_MAX[tf] && (!best || p > best.p)) best = { symbol: s, tf, i, dir, p, q, f, kaynak: 'avci' };
        // İşlem ajanı: avcının havuzunda değilse ve bu tf'te getirdiği tiplerden bir setup varsa masaya getirir
        const st = setupTipi(f); if (ISLEM_GETIR[tf].includes(st.tip) && (!ek || p > ek.p)) ek = { symbol: s, tf, i, dir, p, q, f, kaynak: 'islem', islemTip: st.tip };
      }
      if (!best && ek) best = ek;
      if (sl) best = sl; // SSL sinyali önce gelir
      // Masanın ajanları için vadeli verileriyle özellikleri yeniden hesapla (modelin tahmini değişmez: model bu girdileri kullanmıyor)
      if (best) { const v = await vadeliCanli(s); if (v) { best.f = avciFeatures(ctx, tf, { ...DD, _ek: { ...DD._ek, fu: v.fu, liq: v.liq } }, i, best.dir, trg); best.vadeli = true; } }
      n++; if (best) out.push(best);
    });
    const bu = out.filter((x) => x.tf === tf); console.log(`Avcı ${tf}: ${n} coin tarandı · avcı ${bu.filter((x) => x.kaynak === 'avci').length} + işlem ajanı ${bu.filter((x) => x.kaynak === 'islem').length} aday · ısı haritası ${e.n} coin`);
  }
  return out;
}

// ---- Ajanlar masası avcının önünde (kullanıcı 05.12 "bütün masaları avcının önüne koy 15dk-1sa-4sa") ----
// Havuz ve kural ileriye dönük testten (05.12, bekleme süresi masadan sonra, canlıdaki gibi):
//  15dk: avcının en iyi %10'u · setup ajanı bir setup tanıdı + (dip/tepe dönüşü ya da trend onayı) + vetosuz  (TrendFlex'siz model: +0.05R, günde ~111, 4/6)
//  1sa : avcının en iyi %10'u · ilk 5 ajandan (trend, makro, balina, likidasyon, hacim) ≥3 onay, onay > red, vetosuz (+0.13R, günde ~36, 4/5)
//  4sa : avcının en iyi %5'i  · setup ajanı kırılım tanıdı                                                    (+0.23R, günde ~2, 4/5)
//  (%20 ve tüm adaylar havuzunda masa artıya geçemedi)
const ESKI = ['trend', 'makro', 'balina', 'likidasyon', 'hacim'];
export const MASA_KURAL = { '15m': 'işlem ajanı setup + (dip ya da trend onayı) + teknik red değil + vetosuz', '1h': '5 ajandan ≥3 onay + teknik red değil, vetosuz', '4h': 'kırılım setupı' };
export function avciMasa(a, stopPct, haber = []) {
  const h = haber.find((x) => x.coinler.includes(a.symbol) && x.yon && x.yon !== a.dir);
  const m = ajanMasasi(a.f, stopPct, h ? { ters: h.baslik_tr || h.baslik } : null, a.tf);
  const st = m.setup; const veto = m.veto.length > 0;
  const on = ESKI.filter((k) => m.o[k] === 1).length, red = ESKI.filter((k) => m.o[k] === -1).length;
  // 15dk: teknik ajan (TradingView derecelendirmesi gibi) red verirse geçmez (kullanıcı 05.12; test: +0.05R → +0.18R, günde 111 → 63)
  const vetoSsl = m.veto.some((x) => !x.startsWith('risk: stop')); // SSL testinde stop vetosu yoktu
  const gecti = a.kaynak === 'ssl' ? (a.tf === '15m' ? a.q <= 5 : a.tf === '1h' ? a.q <= 20 && on >= 3 && on > red && !vetoSsl : a.q <= 20 && on >= 3 && on > red && m.o.teknik !== -1 && !vetoSsl)
    : a.tf === '15m' ? !!st.tip && (st.tip === 'dip' || m.o.trend === 1) && m.o.teknik !== -1 && !veto
    : a.tf === '1h' ? !veto && on >= 3 && on > red && m.o.teknik !== -1
    : a.tf === '4h' ? st.tip === 'kirilim' : false;
  return { gecti, kural: a.kaynak === 'ssl' ? SSL_KURAL[a.tf] : MASA_KURAL[a.tf], o: m.o, onay: m.onay, red: m.red, veto: m.veto, setup: { tip: st.tip, kovalama: !!st.kovalama, nedenler: st.nedenler }, likidasyon: m.likidasyon, teknik: m.teknik };
}

// Ajanlar masası BİLGİ olarak (kullanıcı 05.12 akşam: "avcıyı kaldır, bu bölüm ajanlar masası olsun, bunlar bilgi versin"):
// SSL sinyalleri elenmez; her sinyale trend, makro, balina, likidasyon, hacim, işlem, teknik ajanlarının görüşü ve risk/haber uyarısı eklenir
export async function masaBilgi(sigs, inds, btc) {
  if (!sigs.length) return;
  const MAKRO = (MAKRO_ON.t > Date.now() - 10 * 60e3 && MAKRO_ON.m) || (MAKRO_ON.m = await makroCanli()); MAKRO_ON.t = Date.now();
  let haber = []; try { haber = await haberRadar(24); } catch (e) { console.log(`haber radarı: ${e.message}`); }
  // 🚨 Son dakika önemli haberler: mesajda İndikatörler bölümünün altında (kullanıcı 05.12)
  try { const sd = await sonDakikaOzet(12, 4); for (const s of sigs) s.sonDakika = sd; } catch (e) { console.log(`son dakika: ${e.message}`); }
  // 3 sinyal aynı anda (çok sinyalli kapanışlarda tarama süre sınırına takılmasın)
  await pool(sigs, 3, async (s) => {
    try {
      const D = inds.get(s.symbol); const ind = D?.[s.tf]; if (!ind) return; const i = ind.k.t.indexOf(s.triggerBarTime); if (i < 0) return;
      const sp = await spotCanli(s.symbol, s.tf); const v = await vadeliCanli(s.symbol);
      const DD = { ...D, _ek: { sp: sp ? { [s.tf]: sp } : {}, fu: v?.fu || null, liq: v?.liq || null } };
      const f = avciFeatures({ BTC: btc, HEAT: {}, MAKRO, EK: true }, s.tf, DD, i, s.dir, triggers(ind));
      const h = haber.find((x) => x.coinler.includes(s.symbol) && x.yon && x.yon !== s.dir);
      const m = ajanMasasi(f, s.stopPct, h ? { ters: h.baslik_tr || h.baslik } : null, s.tf);
      // Trend ajanı mesajdaki Trend Durumu bölümüyle aynı karar (4 zaman dilimi): ≥3 lehte ✅, ≥2 ters ❌, değilse ➖ (çelişmesin)
      if (s.trends) { const T = Object.values(s.trends); const n = T.filter((x) => x === s.dir).length, op = T.filter((x) => x === -s.dir).length;
        m.o.trend = n >= 3 ? 1 : op >= 2 ? -1 : 0; m.onay = Object.values(m.o).filter((x) => x === 1).length; m.red = Object.values(m.o).filter((x) => x === -1).length; }
      // 📰 Haber ajanı (kullanıcı 05.12: "işlem ajanını kaldır, haber ajanı çalışsın"): coine/hisseye özel haberler + piyasa geneli
      const coinH = await haberCoin(s.symbol, s.group, haber); const piyasaH = haber.filter((x) => x.tum_piyasa && !x.coinler.includes(s.symbol)).map((x) => ({ ...x, yon: x.yon || duygu(x.baslik) }));
      const pNet = piyasaH.reduce((a, x) => a + x.yon, 0); // piyasa geneli tek başına ancak güçlüyse (net ≥3) oy verir
      const puan = coinH.reduce((a, x) => a + x.yon * (x.sert ? 2 : 1), 0) + Math.sign(pNet) * (Math.abs(pNet) >= 3 ? 1 : 0.5);
      delete m.o.setup; m.o.haber = puan * s.dir >= 1 ? 1 : puan * s.dir <= -1 ? -1 : 0;
      m.onay = Object.values(m.o).filter((x) => x === 1).length; m.red = Object.values(m.o).filter((x) => x === -1).length;
      const say = (L) => ({ olumlu: L.filter((x) => x.yon > 0).length, olumsuz: L.filter((x) => x.yon < 0).length, toplam: L.length });
      const haberOzet = { coin: say(coinH), piyasa: say(piyasaH), liste: [...coinH.slice(0, 3), ...piyasaH.filter((x) => x.yon || x.sert).slice(0, 2)] };
      s.avci = { kaynak: 'masa', tf: s.tf, dir: s.dir, haberOzet, masa: { o: m.o, onay: m.onay, red: m.red, veto: m.veto, setup: { tip: m.setup.tip, kovalama: !!m.setup.kovalama, nedenler: m.setup.nedenler }, likidasyon: m.likidasyon, teknik: m.teknik } };
      await sleep(200);
    } catch (e) { console.log(`masa bilgi ${s.symbol}: ${e.message}`); }
  });
}
const MAKRO_ON = { t: 0, m: null };

// Sinyal verilen coin için ek bilgi (modele henüz giremeyen 30 günlük vadeli veriler + haber): mesajda gösterilir
export async function avciBilgi(sigs, get) {
  if (!sigs.length) return;
  let haber = []; try { haber = await haberRadar(24); } catch (e) { console.log(`haber radarı: ${e.message}`); }
  const makroHaber = haber.filter((h) => h.tum_piyasa && h.sert).slice(0, 2);
  for (const s of sigs) {
    const bilgi = { haber: s.avci.haberOzet ? s.avci.haberOzet.liste : [...haber.filter((h) => h.coinler.includes(s.symbol)).slice(0, 2), ...makroHaber] };
    for (const h of bilgi.haber) h.baslik_tr ||= await turkce(h);
    try {
      const [top, glo, oi] = await Promise.all([
        get('/futures/data/topLongShortPositionRatio', { symbol: s.symbol, period: '1h', limit: 2 }),
        get('/futures/data/globalLongShortAccountRatio', { symbol: s.symbol, period: '1h', limit: 2 }),
        get('/futures/data/openInterestHist', { symbol: s.symbol, period: '1h', limit: 200 }),
      ]);
      if (top?.length) bilgi.balinaLS = +top[top.length - 1].longShortRatio;
      if (glo?.length) bilgi.kalabalikLS = +glo[glo.length - 1].longShortRatio;
      if (oi?.length > 30) {
        const o = { t: oi.map((x) => x.timestamp), oi: oi.map((x) => +x.sumOpenInterest), val: oi.map((x) => +x.sumOpenInterestValue) };
        const h = o.t.length - 1; bilgi.likit7 = liqSeviye(o, 168); bilgi.likit24 = liqSeviye(o, 24); bilgi.harita = liqSeviye(o, 24, 0.2, 8); // 7 günlük ve 24 saatlik likidasyon haritası (kullanıcı 05.12)
        bilgi.oi24 = (o.oi[h] / o.oi[Math.max(0, h - 24)] - 1) * 100;
        const px = (j) => o.val[j] / o.oi[j]; bilgi.fiyat24 = (px(h) / px(Math.max(0, h - 24)) - 1) * 100; // açık pozisyon yorumu için 24s fiyat değişimi
      }
    } catch (e) { console.log(`avcı bilgi ${s.symbol}: ${e.message}`); }
    s.avci.bilgi = bilgi;
    // Likidasyon ajanının 'hedef' kararı mesajdaki 24 saatlik haritayla aynı veriden (kullanıcı 05.12: 'sadece 24 saat'; 7 günlük ±%8 ile çelişiyordu)
    const M = s.avci.masa, H = bilgi.harita;
    if (M?.likidasyon && H && H.ustUsd + H.altUsd > 0) {
      const lehte = s.dir === 1 ? H.ustUsd > H.altUsd * 1.3 : H.altUsd > H.ustUsd * 1.3;
      const giris = M.likidasyon.durum === 'giris' || M.likidasyon.durum === 'ikisi';
      const durum = giris && lehte ? 'ikisi' : giris ? 'giris' : lehte ? 'hedef' : null;
      // 'hedef' artık onay DEĞİL (kullanıcı 05.12 'doğrusu neyse'): 1931 SSL/TrendFlex sinyalinde (02-05.12) hedef yönü ağırken
      // TP1 %33, diğerlerinde %49 (15dk %35/%48, 1sa %24/%52). Red de vermez (kullanıcı: likidasyon ajanı red/veto yok). Test: tools/likidasyon-test.mjs
      M.likidasyon = { ...M.likidasyon, durum, oy: giris && s.tf === '4h' ? 1 : 0 };
      M.o.likidasyon = M.likidasyon.oy; M.onay = Object.values(M.o).filter((x) => x === 1).length; M.red = Object.values(M.o).filter((x) => x === -1).length;
    }
  }
}
