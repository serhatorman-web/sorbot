// 📰 SORBOT Haber kanalı (kullanıcı 05.12 gece): "çok şık, kaliteli haber bülteni saat başı gelsin; son dakika ve acil önemli
// haberler anında gelsin".
//  · sonDakikaGonder: kritik haberler (kuantum/yapay zekâ şifre tehdidi, Nvidia, büyük hack, FED, savaş…) her dakika kontrol edilir
//    (fast.js), her haber bir kez gider (state.haber).
//  · bultenGonder: saat başı (index.js, saatin ilk taramasında) piyasa özeti + piyasa havası + son saatin haberleri.
import { config } from './config.js';
import { send } from './telegram.js';
import { sonDakika, gundem, turkce } from './haber.js';

const HR = '━━━━━━━━━━━━━━━━━━';
const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fiyat = (p) => (p >= 1000 ? p.toLocaleString('tr-TR', { maximumFractionDigits: 0 }) : p >= 1 ? p.toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : p.toLocaleString('tr-TR', { maximumSignificantDigits: 4 }));
const yuzde = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}%`;
const ok = (x) => (x >= 0 ? '🟢' : '🔴');
const saat = (t) => new Date(t).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
const etkiIkon = (y) => (y > 0 ? '🟢' : y < 0 ? '🔴' : '⚪');
const turOf = (h) => (h.yon < 0 ? 'kripto-olumsuz' : h.yon > 0 ? 'kripto-olumlu' : 'makro');

// Yahoo Finance endeks değeri ve son seans değişimi (%); hata → null
async function endeks(kod) {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(kod)}?interval=1d&range=5d`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
    const m = (await r.json()).chart.result[0]; const c = m.indicators.quote[0].close.filter((x) => x != null);
    const fiyat = m.meta.regularMarketPrice ?? c.at(-1); const once = c.length >= 2 ? c.at(-2) : null;
    const deg = m.meta.regularMarketChangePercent ?? (once ? (fiyat / once - 1) * 100 : null);
    // Borsa açık mı (kullanıcı 06.12: "açık/kapalı yazsın"): şu an normal seans saatleri içinde mi
    const rs = m.meta.currentTradingPeriod?.regular; const sn = Date.now() / 1000;
    const acik = rs ? sn >= rs.start && sn < rs.end : null;
    return Number.isFinite(fiyat) && Number.isFinite(deg) ? { fiyat, deg, acik } : null;
  } catch { return null; }
}

// Haber kanalı yoksa (henüz bulunmadıysa) eskisi gibi sinyal kanallarına
// Kullanıcı 05.12 gece: "sinyal kanallarına bülten gönderme" → haberler SADECE SORBOT Haber kanalına (yedek yok)
function haberKanallari() {
  return config.channels.HABER ? [config.channels.HABER] : [];
}

// 🚨 SON DAKİKA · ÖNEMLİ HABER: ayrı mesaj, anında. Dönen: gönderilen haber sayısı
export async function sonDakikaGonder(state, tick) {
  state.haber ||= {};
  for (const [k, t] of Object.entries(state.haber)) if (t < Date.now() - 3 * 86400e3) delete state.haber[k];
  const ilk = !Object.keys(state.haber).length; // ilk çalışmada geçmiş birikimi yağdırma: son 30 dk
  const liste = (await sonDakika(ilk ? 30 : 90)).filter((h) => !state.haber[h.baslik.toLowerCase()]);
  if (!liste.length || !haberKanallari().length) return 0; // haber kanalı yoksa hiçbir yere gitmez
  if (typeof tick === 'function') tick = await tick().catch(() => null); // fiyatlar sadece haber varsa çekilir (her dakika istek atmasın)
  const kanallar = haberKanallari();
  let n = 0;
  for (const h of liste.slice(0, 3)) { // bir seferde en fazla 3 haber
    state.haber[h.baslik.toLowerCase()] = Date.now();
    const tr = await turkce({ ...h, tur: turOf(h) });
    const etki = h.yon < 0 ? '🔴 Piyasa için olumsuz olabilir (satış baskısı riski)' : h.yon > 0 ? '🟢 Piyasa için olumlu olabilir' : '⚪ Etkisi belirsiz, oynaklık artabilir';
    const fiy = tick ? [['BTCUSDT', 'BTC'], ['ETHUSDT', 'ETH']].map(([s, ad]) => { const t = tick.get(s); return t ? `${ad} ${fiyat(t.last)}$ (${yuzde(t.changePct)})` : null; }).filter(Boolean).join(' · ') : '';
    const msg = `🚨 <b>SON DAKİKA · ÖNEMLİ HABER</b>${h.sert ? ' ⚠️' : ''}\n${HR}\n\n` +
      `📰 <b>${esc(tr)}</b>\n<i>${esc(h.baslik)}</i>\n\n` +
      `🏷 Konu: ${esc(h.konu)}\n📊 Olası etki: ${etki}\n` + (fiy ? `💰 Şu an: ${fiy}\n` : '') +
      `🕒 ${saat(h.zaman)} · ${esc(h.kaynak)}` + (h.link ? ` · <a href="${esc(h.link)}">Habere git</a>` : '');
    for (const ch of kanallar) try { await send(msg, ch); } catch (e) { console.log(`son dakika gönderilemedi (${ch}): ${e.message}`); }
    n++;
  }
  if (n) console.log(`Son dakika haber: ${n} gönderildi`);
  return n;
}

// 📰 Saat başı bülten. groupOf: sembol → grup (KRIPTO/NASDAQ). Saatte bir kez (state.bulten), saatin ilk 20 dakikasında
export async function bultenGonder(state, tick, groupOf, now = Date.now()) {
  const saatNo = Math.floor(now / 3600e3);
  // Bülten sadece SORBOT Haber kanalına (sinyal kanallarına saat başı bülten düşmesin)
  if (!config.channels.HABER || state.bulten === saatNo || (now % 3600e3) > 20 * 60e3 || !tick?.size) return false;
  state.bulten = saatNo;
  const tarih = new Date(now).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', weekday: 'long' });
  const L = [`📰 <b>SORBOT HABER BÜLTENİ</b>`, `🗓 ${tarih} · 🕐 ${saat(Math.floor(now / 3600e3) * 3600e3)}`, HR, ''];

  // 💰 Piyasa özeti
  L.push('💰 <b>PİYASA ÖZETİ</b> <i>(24 saat)</i>');
  for (const [s, ad] of [['BTCUSDT', '₿ Bitcoin'], ['ETHUSDT', 'Ξ Ethereum'], ['SOLUSDT', '◎ Solana'], ['BNBUSDT', '🔶 BNB'], ['XRPUSDT', '💠 XRP']]) {
    const t = tick.get(s); if (t) L.push(`${ad}: <b>${fiyat(t.last)}$</b> ${ok(t.changePct)} ${yuzde(t.changePct)}`);
  }
  // Endeksler fiyatıyla (kullanıcı 06.12: "nasdaq da fiyat olsun, dow jones ve sp500 de eklensin, hepsinde fiyat olsun").
  // Binance'te Dow Jones yok → gerçek endeks değerleri Yahoo Finance'ten; alınamazsa Binance QQQ/SPY
  const durum = (a) => (a == null ? '' : a ? ' · 🔓 <b>Açık</b>' : ' · 🔒 <b>Kapalı</b> <i>(son seans)</i>');
  let abd = null; // ABD borsası açık mı (Nvidia satırı için)
  for (const [kod, ad, yedek] of [['^NDX', 'Nasdaq 100', 'QQQUSDT'], ['^DJI', 'Dow Jones', null], ['^GSPC', 'S&P 500', 'SPYUSDT']]) {
    const e = await endeks(kod); if (e && abd == null) abd = e.acik; const t = !e && yedek ? tick.get(yedek) : null;
    if (e) L.push(`🏛 ${ad}: <b>${fiyat(e.fiyat)}</b> ${ok(e.deg)} ${yuzde(e.deg)}${durum(e.acik)}`);
    else if (t) L.push(`🏛 ${ad} (${yedek.replace(/USDT$/, '')}): <b>${fiyat(t.last)}$</b> ${ok(t.changePct)} ${yuzde(t.changePct)}`);
  }
  const nv = tick.get('NVDAUSDT'); if (nv) L.push(`🟩 Nvidia: <b>${fiyat(nv.last)}$</b> ${ok(nv.changePct)} ${yuzde(nv.changePct)}${abd == null ? '' : abd ? ' · 🔓 <b>Açık</b>' : ' · 🔒 <b>Kapalı</b>'}`);

  // 🌡 Piyasa havası: takip edilen kripto coinler
  const kripto = [...groupOf.entries()].filter(([, g]) => g === 'KRIPTO').map(([s]) => [s, tick.get(s)]).filter(([, t]) => t);
  if (kripto.length) {
    const up = kripto.filter(([, t]) => t.changePct > 0).length, dn = kripto.length - up;
    const pay = up / kripto.length;
    const hava = pay >= 0.65 ? '🟢 Alıcılar baskın, piyasa genelinde yükseliş' : pay <= 0.35 ? '🔴 Satıcılar baskın, piyasa genelinde düşüş' : '⚪ Karışık, net yön yok';
    const sicak = kripto.filter(([, t]) => t.quoteVolume >= 5e6);
    const sirali = [...sicak].sort((a, b) => b[1].changePct - a[1].changePct);
    const kisa = ([s, t]) => `${s.replace(/USDT$/, '')} ${yuzde(t.changePct)}`;
    L.push('', '🌡 <b>PİYASA HAVASI</b>', `${kripto.length} coinin <b>${up}</b>'i yükselişte, <b>${dn}</b>'i düşüşte → ${hava}`);
    if (sirali.length >= 6) {
      L.push(`🚀 Öne çıkanlar: ${sirali.slice(0, 3).map(kisa).join(' · ')}`);
      L.push(`📉 Geride kalanlar: ${sirali.slice(-3).reverse().map(kisa).join(' · ')}`);
    }
  }

  // 🚨 Son saatin kritik haberleri + 🗞 gündem
  let haberler = [];
  try { haberler = await gundem(60); if (haberler.length < 3) haberler = await gundem(180); } catch (e) { console.log(`bülten gündem: ${e.message}`); }
  const kritik = haberler.filter((h) => h.kritik).slice(0, 3);
  const diger = haberler.filter((h) => !h.kritik).slice(0, 6 - kritik.length);
  const satir = async (h, ikon) => {
    const tr = await turkce({ ...h, tur: turOf(h) });
    return `${ikon} <b>${esc(tr)}</b>\n      <i>${esc(h.kaynak)} · ${saat(h.zaman)}</i>${h.link ? ` · <a href="${esc(h.link)}">oku</a>` : ''}`;
  };
  if (kritik.length) {
    L.push('', HR, '🚨 <b>ÖNEMLİ GELİŞMELER</b>');
    for (const h of kritik) L.push(await satir(h, h.sert ? '⚠️' : etkiIkon(h.yon)), `      🏷 ${esc(h.konu)}`);
  }
  L.push('', HR, '🗞 <b>GÜNDEM</b> <i>(son saatin haberleri)</i>');
  if (diger.length) for (const h of diger) L.push(await satir(h, etkiIkon(h.yon)));
  else L.push('➖ Son saatte öne çıkan yeni haber yok');

  L.push('', HR, `<i>🟢 olumlu · 🔴 olumsuz · ⚪ nötr · Bir sonraki bülten ${saat((saatNo + 1) * 3600e3)}'da · Son dakika haberleri bu kanala anında gelir.</i>`,
    '<i>Yatırım tavsiyesi değildir.</i>');
  try { await send(L.join('\n'), config.channels.HABER); } catch (e) { console.log(`bülten gönderilemedi: ${e.message}`); }
  console.log('📰 Haber bülteni gönderildi');
  return true;
}
