// General AVCI — 10. grup: haber radarı (kullanıcı 05.12: "haberlere bakacak, Nvidia çöküşü gibi olayları kendi bulacak").
// Ücretsiz kaynaklar: Binance duyuruları (listeleme / delist / haberler), Cointelegraph RSS, Yahoo Finance RSS (Nvidia, Nasdaq, BTC).
// Başlıkları anahtar kelimelerle sınıflar (kripto kritik olumsuz / olumlu, makro), ilgili coinlere bağlar.
// Geçmiş haber arşivi ücretsiz olmadığı için geçmişte test edilemez → canlıda sinyale UYARI / DESTEK olarak eklenir, tek başına sinyal üretmez.
// Kullanım: node src/haber.js [saat=24]
import fs from 'node:fs';

const UA = { 'User-Agent': 'Mozilla/5.0' };
const KURAL = [
  { tur: 'kripto-olumsuz', yon: -1, re: /\b(exchange inflows?|hack(ed)?|exploit(ed)?|drain(ed)?|stolen|breach|delist(ing)?|removal of|depeg(ged)?|insolven\w*|bankrupt\w*|sues?|lawsuit|charged|ban(s|ned)?|halt(s|ed)? withdrawals?|outflows?|unlock|liquidat\w+)\b/i },
  { tur: 'kripto-olumlu', yon: 1, re: /\b(will (add|list)|listing|launchpool|hodler airdrops?|etf (approv\w+|launch\w*)|inflows?|mainnet|buyback|partnership|integrat\w+|reserve)\b/i },
  { tur: 'makro', yon: 0, re: /\b(fed|fomc|powell|rate (cut|hike)s?|interest rates?|cpi|inflation|payrolls?|jobs report|tariffs?|recession|treasury|yields?|nvidia|nasdaq|wall street|stocks? (slip|fall|drop|tumble|plunge|rally|jump)\w*|sell-?off|ai (worries|bubble))\b/i },
];
const SERT = /\b(plunge|crash|dive|drops? further|misses|tumble|sharp drop|sell-?off|hack|exploit|delist|depeg|bankrupt|investigat\w+|material weakness)\w*/i;
const AD = { BITCOIN: 'BTC', ETHEREUM: 'ETH', ETHER: 'ETH', SOLANA: 'SOL', DOGECOIN: 'DOGE', CARDANO: 'ADA', RIPPLE: 'XRP', CHAINLINK: 'LINK', AVALANCHE: 'AVAX', POLKADOT: 'DOT', LITECOIN: 'LTC', TRON: 'TRX', SUI: 'SUI', TONCOIN: 'TON', PEPE: 'PEPE' };

function semboller() {
  const s = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) s.push(...l.split(/\s+/)); }
  return s.filter((x) => x.endsWith('USDT'));
}
const taban = (s) => s.replace(/USDT$/, '').replace(/^1000+/, '');
const rss = (xml, kaynak) => xml.split('<item>').slice(1).map((it) => {
  const g = (tag) => { const m = it.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`)); return m ? m[1].trim() : ''; };
  return { kaynak, baslik: g('title').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;|’/g, "'"), zaman: Date.parse(g('pubDate')), link: g('link') };
});
async function oku(url, json) { try { const r = await fetch(url, { headers: UA }); if (!r.ok) return null; return json ? r.json() : r.text(); } catch { return null; } }

// Başlığı Türkçeye çevir (kullanıcı 05.12: "İngilizce olmasın, Türkçe olsun"); çeviri alınamazsa konu etiketiyle Türkçe özet
const CEVIRI = new Map();
export async function turkce(h) {
  if (CEVIRI.has(h.baslik)) return CEVIRI.get(h.baslik);
  let t = null;
  try { const r = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=tr&dt=t&q=' + encodeURIComponent(h.baslik), { headers: UA });
    if (r.ok) { const j = await r.json(); t = j[0].map((x) => x[0]).join('').trim() || null; } } catch { t = null; }
  // Google sınır koyarsa (429) ikinci ücretsiz çevirmen: MyMemory
  if (!t) try { const r = await fetch('https://api.mymemory.translated.net/get?langpair=en|tr&q=' + encodeURIComponent(h.baslik), { headers: UA });
    if (r.ok) { const j = await r.json(); const x = j?.responseData?.translatedText; if (j?.responseStatus === 200 && x && !/MYMEMORY WARNING/i.test(x)) t = x.trim(); } } catch { t = null; }
  if (!t) return (h.tur === 'makro' ? 'Makro haber' : h.tur === 'kripto-olumsuz' ? 'Olumsuz haber' : 'Olumlu haber') + ' (çevrilemedi): ' + h.baslik; // önbelleğe alma, sonra tekrar denensin
  CEVIRI.set(h.baslik, t); return t;
}

export async function haberRadar(saat = 24) {
  const out = [];
  const bn = await oku('https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=20', true);
  for (const c of bn?.data?.catalogs || []) if ([48, 49, 161].includes(c.catalogId)) for (const a of c.articles || []) out.push({ kaynak: `Binance · ${c.catalogName}`, baslik: a.title, zaman: a.releaseDate, link: `https://www.binance.com/en/support/announcement/${a.code}` });
  const ct = await oku('https://cointelegraph.com/rss'); if (ct) out.push(...rss(ct, 'Cointelegraph'));
  const yh = await oku('https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA,QQQ,BTC-USD&region=US&lang=en-US'); if (yh) out.push(...rss(yh, 'Yahoo Finance'));
  const sy = semboller(); const tabanlar = new Map(sy.map((s) => [taban(s), s]));
  const sinir = Date.now() - saat * 3600e3; const gor = new Set(); const sonuc = [];
  for (const h of out.sort((a, b) => b.zaman - a.zaman)) {
    if (!h.zaman || h.zaman < sinir || gor.has(h.baslik)) continue; gor.add(h.baslik);
    const k = KURAL.find((r) => r.re.test(h.baslik)); if (!k) continue;
    const coinler = new Set();
    for (const w of h.baslik.match(/\b[A-Z0-9]{2,10}\b/g) || []) if (tabanlar.has(w)) coinler.add(tabanlar.get(w));
    for (const [ad, tk] of Object.entries(AD)) if (new RegExp(`\\b${ad}\\b`, 'i').test(h.baslik) && tabanlar.has(tk)) coinler.add(tabanlar.get(tk));
    const delist = /delist|removal of/i.test(h.baslik);
    sonuc.push({ ...h, tur: k.tur, yon: k.yon, sert: SERT.test(h.baslik) || delist, coinler: [...coinler], tum_piyasa: k.tur === 'makro' || coinler.has('BTCUSDT') });
  }
  return sonuc;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('src/haber.js')) {
  const r = await haberRadar(Number(process.argv[2] || 24));
  const ik = { 'kripto-olumsuz': '🔴', 'kripto-olumlu': '🟢', makro: '🌐' };
  console.log(`Haber radarı · son ${process.argv[2] || 24} saat · ${r.length} önemli başlık`);
  for (const h of r) console.log(`${ik[h.tur]}${h.sert ? '⚠️' : ''} ${new Date(h.zaman).toISOString().slice(5, 16).replace('T', ' ')} · ${h.kaynak} · ${h.baslik}${h.coinler.length ? ' → ' + h.coinler.join(', ') : h.tum_piyasa ? ' → tüm piyasa' : ''}`);
}
