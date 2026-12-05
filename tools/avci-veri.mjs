// General AVCI için ek veri (kullanıcı 05.12: balina, spot/vadeli akış, likidasyon, fonlama, açık pozisyon, long/short).
// Binance ücretsiz uçları; Binance'i yormamak için tek tek ve gecikmeli. Önbellek ../veri/fut ve ../veri/spot (12 saat geçerli).
//  - Vadeli (1 saatlik, Binance sadece son 30 günü veriyor): açık pozisyon (+değeri → fiyat), büyük oyuncu long/short pozisyon oranı,
//    tüm hesaplar long/short oranı, agresif alım/satım hacmi; fonlama oranı geçmişi (~330 gün)
//  - Spot mumlar (15dk/1sa/4sa, vadeli önbelleğiyle aynı uzunlukta): agresif alıcı hacmi ve işlem sayısı (ortalama işlem büyüklüğü → balina)
// Kullanım: node tools/avci-veri.mjs [LIM=n ortam değişkeni]
import fs from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
if (Number(process.env.LIM)) syms.length = Number(process.env.LIM);
const FDIR = new URL('../../veri/fut/', import.meta.url), SDIR = new URL('../../veri/spot/', import.meta.url);
fs.mkdirSync(FDIR, { recursive: true }); fs.mkdirSync(SDIR, { recursive: true });
const fresh = (f) => fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 12 * 3600e3;

async function get(url) {
  for (let t = 0; t < 4; t++) {
    const r = await fetch(url);
    if (r.status === 429 || r.status === 418) { console.log('Binance sınır', r.status, 'bekleniyor'); await sleep(90e3); continue; }
    await sleep(350);
    if (r.status === 400) return null; // sembol yok (ör. spotta olmayan coin)
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url.split('?')[0]}`);
    return r.json();
  }
  throw new Error('Binance sınırı aşılamadı');
}
// futures/data uçları: 500'lük sayfalar, son 30 gün
async function hist(path, symbol) {
  let out = []; let end = Date.now(); const from = Date.now() - 30 * 864e5 + 3600e3;
  for (let p = 0; p < 3; p++) {
    const a = await get(`https://fapi.binance.com/futures/data/${path}?symbol=${symbol}&period=1h&limit=500&endTime=${end}`);
    if (!a || !a.length) break; out = a.concat(out); end = a[0].timestamp - 1; if (a.length < 500 || a[0].timestamp <= from) break;
  }
  const seen = new Set(); return out.filter((x) => (seen.has(x.timestamp) ? false : seen.add(x.timestamp))).sort((a, b) => a.timestamp - b.timestamp);
}
async function fut(s) {
  const f = new URL(`${s}.json`, FDIR); if (fresh(f)) return;
  const oi = await hist('openInterestHist', s), top = await hist('topLongShortPositionRatio', s), glo = await hist('globalLongShortAccountRatio', s), tk = await hist('takerlongshortRatio', s);
  const fr = (await get(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${s}&limit=1000`)) || [];
  fs.writeFileSync(f, JSON.stringify({
    oi: { t: oi.map((x) => x.timestamp), oi: oi.map((x) => +x.sumOpenInterest), val: oi.map((x) => +x.sumOpenInterestValue) },
    top: { t: top.map((x) => x.timestamp), r: top.map((x) => +x.longShortRatio) },
    glo: { t: glo.map((x) => x.timestamp), r: glo.map((x) => +x.longShortRatio) },
    tk: { t: tk.map((x) => x.timestamp), buy: tk.map((x) => +x.buyVol), sell: tk.map((x) => +x.sellVol) },
    fr: { t: fr.map((x) => x.fundingTime), r: fr.map((x) => +x.fundingRate) },
  }));
}
// spot sembol adı: 1000PEPEUSDT → PEPEUSDT; mum fiyatı ölçeklenir ama sadece hacim/oran kullanılıyor
const spotName = (s) => s.replace(/^1000+(?=[A-Z])/, '').replace(/^1M/, '');
const PAGES = { '15m': 6, '1h': 5, '4h': 3 };
async function spot(s) {
  for (const tf of ['15m', '1h', '4h']) {
    const f = new URL(`${s}_${tf}.json`, SDIR); if (fresh(f)) continue;
    let rows = []; let end = Date.now();
    for (let p = 0; p < PAGES[tf]; p++) {
      const a = await get(`https://api.binance.com/api/v3/klines?symbol=${spotName(s)}&interval=${tf}&limit=1000&endTime=${end}`);
      if (!a || !a.length) break; rows = a.concat(rows); end = a[0][0] - 1; if (a.length < 1000) break;
    }
    rows = rows.filter((x) => x[6] < Date.now());
    fs.writeFileSync(f, JSON.stringify({ t: rows.map((x) => x[0]), c: rows.map((x) => +x[4]), v: rows.map((x) => +x[5]), qv: rows.map((x) => +x[7]), n: rows.map((x) => +x[8]), tbv: rows.map((x) => +x[9]) }));
  }
}
const t0 = Date.now(); let done = 0;
const kuyruk = ['BTCUSDT', ...syms.filter((x) => x !== 'BTCUSDT')];
// iki işçi: biri vadeli uçlarını, diğeri spot mumlarını çeker (farklı Binance sunucuları, her biri kendi içinde sıralı)
async function isci(fn) { for (const s of kuyruk) { try { await fn(s); } catch (e) { console.log(s, e.message); } } }
let bitti = 0; const say = () => { if (++bitti % 50 === 0) console.log(`  ek veri: ${bitti}/${kuyruk.length * 2} iş · ${((Date.now() - t0) / 60e3).toFixed(1)} dk`); };
await Promise.all([isci(async (s) => { await fut(s); say(); }), isci(async (s) => { await spot(s); say(); })]);
void done;
console.log(`bitti · ${((Date.now() - t0) / 60e3).toFixed(1)} dk`);
