import { config, TF_LABEL, TF_MS, TREND_TFS, GROUP_LABEL, SYMBOL_NAMES } from './config.js';
import { IND_GROUP, CORE } from './analyze.js';

// Bölüm başlıklarının altındaki yatay çizgi (Telegram HTML'de <hr> yok, karakterle çizilir)
const HR = '━━━━━━━━━━━━━━━━━━';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function decimals(tick, price) {
  if (tick > 0) return Math.max(0, Math.min(8, Math.round(-Math.log10(tick))));
  return price >= 1000 ? 2 : price >= 1 ? 4 : 6;
}
function money(x) {
  if (!Number.isFinite(x)) return '-';
  if (x >= 1e9) return (x / 1e9).toFixed(2) + 'B$';
  if (x >= 1e6) return (x / 1e6).toFixed(1) + 'M$';
  if (x >= 1e3) return (x / 1e3).toFixed(0) + 'K$';
  return x.toFixed(0) + '$';
}
const trendTxt = (t) => (t === 1 ? '🟢 Yükseliş' : t === -1 ? '🔴 Düşüş' : '⚪ Yatay');
const voteTxt = (v) => (v === 1 ? '🟢 AL' : v === -1 ? '🔴 SAT' : '⚪ NÖTR');
const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);

const has = (x) => x !== null && x !== undefined && Number.isFinite(x);
const signed = (x, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}%`;
// 10 kutulu alıcı/satıcı çubuğu
const bar = (buyShare) => { const g = Math.round(buyShare * 10); return '🟩'.repeat(g) + '🟥'.repeat(10 - g); };

// Hacim ve para akışı: her satır sade Türkçe yorum + yön puanı (+1 yükseliş, −1 düşüş)
function volumeSection(sig, meta, ex) {
  const L = [];
  let bias = 0;
  L.push('📊 <b>Hacim ve Para Akışı</b>', HR);
  L.push(`💵 24s hacim: <b>${money(meta.quoteVolume)}</b> · ${meta.changePct >= 0 ? '📈' : '📉'} 24s: <b>${signed(meta.changePct)}</b>`);

  // Mum hacmi
  const vr = sig.volRatio;
  const up = sig.candleDir >= 0;
  let vTxt;
  if (vr >= 2) { vTxt = up ? '🔥 Hacim patlaması, güçlü alım girişi' : '🔥 Hacim patlaması, güçlü satış'; bias += up ? 2 : -2; }
  else if (vr >= 1.2) { vTxt = up ? '📢 Yüksek hacimli alım girişi' : '📢 Yüksek hacimli satış'; bias += up ? 1 : -1; }
  else if (vr >= 0.7) vTxt = '⚪ Normal hacim';
  else vTxt = '🔈 Düşük hacim, ilgi zayıf';
  L.push(`🔊 Mum hacmi: <b>${vr.toFixed(1)}x</b> ortalama → ${vTxt}`);

  // Hacimli kırılım tetiği
  const brk = sig.trigger.find((t) => t.startsWith('Hacimli kırılım'));
  if (brk) L.push(sig.dir === 1 ? '💥 <b>Hacimli kırılım:</b> zirve hacimle kırıldı → yükseliş gelebilir' : '💥 <b>Hacimli kırılım:</b> dip hacimle kırıldı → düşüş gelebilir');

  // Alıcı / satıcı
  const tb = sig.takerBuy;
  const side = tb >= 0.55 ? '🟢 Alıcılar baskın' : tb <= 0.45 ? '🔴 Satıcılar baskın' : '⚪ Dengeli';
  if (tb >= 0.55) bias++; else if (tb <= 0.45) bias--;
  L.push(`🧲 Alıcı/Satıcı: ${bar(tb)} %${(tb * 100).toFixed(0)} / %${(100 - tb * 100).toFixed(0)} → ${side}`);

  // Açık pozisyon + fiyat
  if (has(ex.oiChangePct)) {
    const oiUp = ex.oiChangePct > 0.3;
    const oiDn = ex.oiChangePct < -0.3;
    const pUp = (sig.priceChg4 ?? 0) >= 0;
    let t = '⚪ Yeni para girişi yok, pozisyonlar sabit';
    if (oiUp && pUp) { t = '🟢 Yeni para giriyor, yükseliş güçlü'; bias++; }
    else if (oiUp && !pUp) { t = '🔴 Yeni short açılıyor, düşüş güçlü'; bias--; }
    else if (oiDn && pUp) t = '🟡 Short\'lar kapanıyor (sıkışma), yükseliş zayıf olabilir';
    else if (oiDn && !pUp) t = '🟡 Long\'lar kapanıyor, düşüş yavaşlayabilir';
    const sure = { '15m': 'son 1 saat', '1h': 'son 4 saat', '4h': 'son 16 saat' }[sig.tf] || 'son 4 mum';
    L.push(`📦 Açık pozisyon: <b>${money(ex.oiValue)}</b> (${sure} ${signed(ex.oiChangePct)}) → ${t}`);
  }

  // Fonlama oranı (funding): vadelide long ve short açanlar arasında 8 saatte bir yapılan ödeme.
  // Artı → long açanlar short açanlara öder (alıcılar baskın), eksi → short açanlar long açanlara öder (satıcılar baskın).
  if (has(ex.funding)) {
    const f = ex.funding * 100;
    let t = '⚪ Normal seviye, alıcılar ve satıcılar dengede';
    if (f === 0) t = '⚪ Ödeme yok, alıcılar ve satıcılar dengede (yön bilgisi vermiyor)';
    else if (f >= 0.05) { t = '🔴 Alıcılar çok kalabalık ve yüksek ödüyor → ani aşağı silkeleme gelebilir'; bias--; }
    else if (f > 0.01) t = '🟢 Alıcılar satıcılara ödüyor → piyasa alım yönlü';
    else if (f <= -0.03) { t = '🟢 Satıcılar çok kalabalık → ani yukarı fırlama (short sıkışması) gelebilir'; bias++; }
    else if (f < 0) t = '🔴 Satıcılar alıcılara ödüyor → piyasa satış yönlü';
    L.push(`💸 Fonlama oranı: <b>${f.toFixed(4)}%</b> → ${t}`);
  }

  // Long / Short hesap oranı
  if (has(ex.longShort)) {
    const lp = (ex.longShort / (1 + ex.longShort)) * 100;
    let t = '⚪ Dengeli';
    if (lp >= 65) t = '🟡 Herkes long, aşağı silkeleme riski';
    else if (lp <= 40) t = '🟡 Herkes short, yukarı sıkışma riski';
    L.push(`⚖️ Long/Short: <b>%${lp.toFixed(0)} / %${(100 - lp).toFixed(0)}</b> → ${t}`);
  }

  const verdict = bias >= 2 ? '🚀 <b>Hacim yükselişi destekliyor, yükseliş gelebilir</b>'
    : bias <= -2 ? '🔻 <b>Hacim düşüşü destekliyor, düşüş gelebilir</b>'
      : bias === 1 ? '↗️ Hacim hafif alım yönlü' : bias === -1 ? '↘️ Hacim hafif satış yönlü' : '⏸️ Hacim kararsız, net yön yok';
  L.push(`🧭 Özet: ${verdict}`);
  return L;
}

const TF_ICON = { '15m': '⏱️', '1h': '🕐', '4h': '🕓', '1d': '📅' };
const TF_LONG = { '15m': '15 dakika', '1h': '1 saat', '4h': '4 saat', '1d': '1 gün' };

// Trend: her zaman dilimi tek satır + işleme göre yorum + özet
function trendSection(sig) {
  const L = ['📈 <b>Trend Durumu</b>', HR];
  const dirWord = sig.dir === 1 ? 'yükseliş' : 'düşüş';
  for (const t of TREND_TFS) {
    const tr = sig.trends[t];
    const state = tr === 1 ? '🟢 Yükseliş' : tr === -1 ? '🔴 Düşüş' : '⚪ Yatay';
    const fit = tr === sig.dir ? '✅' : tr === 0 ? '➖' : '❌';
    L.push(`${TF_ICON[t]} ${TF_LONG[t]}: <b>${state}</b> ${fit}`);
  }
  const et = sig.entryTrend;
  L.push(et === sig.dir ? `🎯 İşlem ${TF_LABEL[sig.tf]} trendiyle <b>aynı yönde</b>`
    : et === 0 ? `🎯 ${TF_LABEL[sig.tf]} trendi yatay, işlem yeni ${dirWord} başlangıcını yakalıyor`
      : `🎯 İşlem ${TF_LABEL[sig.tf]} trendine <b>ters</b>, dönüş denemesi`);
  const upOk = sig.uppers.filter((u) => u.trend === sig.dir).length;
  const upTxt = sig.uppers.map((u) => TF_LABEL[u.tf]).join(' + ');
  L.push(upOk === sig.uppers.length ? `🏔️ Büyük resim (${upTxt}) <b>${dirWord} yönünü destekliyor</b>`
    : upOk > 0 ? `🏔️ Büyük resim (${upTxt}) kısmen destekliyor`
      : sig.uppers.some((u) => u.trend === -sig.dir) ? `🏔️ Büyük resim (${upTxt}) <b>${dirWord} yönüne ters</b>, risk yüksek`
        : `🏔️ Büyük resim (${upTxt}) yatay, destek zayıf`);
  const n = TREND_TFS.filter((t) => sig.trends[t] === sig.dir).length;
  const opp = TREND_TFS.filter((t) => sig.trends[t] === -sig.dir).length;
  const sum = n === 4 ? `🚀 <b>Tüm zaman dilimleri ${dirWord} yönünde, güçlü trend</b>`
    : n === 3 ? `💪 <b>Trend büyük ölçüde ${dirWord} yönünü destekliyor</b>`
      : opp >= 2 ? '⚠️ <b>Trende karşı işlem, risk yüksek</b>'
        : '⚖️ <b>Trend karışık, temkinli ol</b>';
  L.push(`🧭 Özet: ${sum}`);
  return L;
}

// Tetik olaylarının sade Türkçe açıklaması
function triggerText(t, dir) {
  const up = dir === 1;
  if (t === 'Supertrend dönüşü') return up ? '🔔 <b>Supertrend AL\'a döndü:</b> trend yukarı çevirdi' : '🔔 <b>Supertrend SAT\'a döndü:</b> trend aşağı çevirdi';
  if (t === 'MACD kesişimi') return up ? '📊 <b>MACD yukarı kesti:</b> yükseliş ivmesi başladı' : '📊 <b>MACD aşağı kesti:</b> düşüş ivmesi başladı';
  if (t === 'EMA9/21 kesişimi') return up ? '✂️ <b>Hızlı ortalama yavaşı yukarı kesti</b> (EMA9/21): kısa vade yükselişe döndü' : '✂️ <b>Hızlı ortalama yavaşı aşağı kesti</b> (EMA9/21): kısa vade düşüşe döndü';
  if (t.startsWith('StochRSI dipten')) return '🔄 <b>StochRSI dipten döndü:</b> aşırı satımdan tepki başlıyor';
  if (t.startsWith('StochRSI tepeden')) return '🔄 <b>StochRSI tepeden döndü:</b> aşırı alımdan geri çekilme başlıyor';
  if (t === 'Hacimli VWAP kırılımı') return up ? '📍 <b>Fiyat hacimle günlük ortalamanın (VWAP) üstüne çıktı:</b> alıcılar kontrolü aldı' : '📍 <b>Fiyat hacimle günlük ortalamanın (VWAP) altına indi:</b> satıcılar kontrolü aldı';
  const m = t.match(/^Hacimli kırılım \((\d+) mum (zirvesi|dibi), ([\d.]+)x hacim\)$/);
  if (m) return up ? `💥 <b>Ortalamanın ${m[3]} katı hacimle son ${m[1]} mumun zirvesi kırıldı:</b> yükseliş gelebilir` : `💥 <b>Ortalamanın ${m[3]} katı hacimle son ${m[1]} mumun dibi kırıldı:</b> düşüş gelebilir`;
  if (t.startsWith('Ichimoku')) return up ? '☁️ <b>Fiyat Ichimoku bulutunun üstüne çıktı:</b> yükseliş bölgesine geçti' : '☁️ <b>Fiyat Ichimoku bulutunun altına indi:</b> düşüş bölgesine geçti';
  if (t === 'WaveTrend yeşil yuvarlak') return '🟢 <b>WaveTrend yeşil yuvarlak:</b> WT1 WT2\'yi yukarı kesti, LONG sinyali';
  if (t === 'WaveTrend kırmızı yuvarlak') return '🔴 <b>WaveTrend kırmızı yuvarlak:</b> WT1 WT2\'yi aşağı kesti, SHORT sinyali';
  if (t === 'WaveTrend dipten kesişim') return '🌊 <b>WaveTrend aşırı satımdan yukarı kesti:</b> dip dönüşü sinyali';
  if (t === 'WaveTrend tepeden kesişim') return '🌊 <b>WaveTrend aşırı alımdan aşağı kesti:</b> tepe dönüşü sinyali';
  if (t.startsWith('QQE MOD')) return up ? '🟦 <b>QQE MOD maviye döndü:</b> alım baskısı onaylandı' : '🟪 <b>QQE MOD pembeye döndü:</b> satış baskısı onaylandı';
  if (t.startsWith('Çoklu onay:')) return `🎯 <b>Çoklu onay:</b> ${esc(t.slice(11).trim())} aynı anda ${up ? 'yukarı' : 'aşağı'} döndü; hacimli ${up ? 'yeşil' : 'kırmızı'} mum`;
  const pm = t.match(/^(Pump|Dump) başlangıcı( \(1dk\))?: ([+-][\d.]+%), ([\d.]+)x hacim$/);
  if (pm) {
    const one = !!pm[2];
    const win = one ? "son 1 dk'da" : "son 10 dk'da";
    const lvl = one ? '1 saatlik' : '2 saatlik';
    return pm[1] === 'Pump'
      ? `🚀 <b>Pump başlıyor:</b> ${win} ${pm[3]}, ortalamanın ${pm[4]} katı hacimle ${lvl} zirve kırıldı`
      : `💣 <b>Dump başlıyor:</b> ${win} ${pm[3]}, ortalamanın ${pm[4]} katı hacimle ${lvl} dip kırıldı`;
  }
  return `⚡ ${esc(t)}`;
}

const hhmm = (t) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(t));

// Sinyali gerçekte ne tetikledi: çekirdek göstergelerin tam olarak ne yaptığı ve hangi mumda + sinyal mumu + o mumdaki ek olaylar
function triggerSection(sig) {
  const L = ['⚡ <b>Sinyali Ne Tetikledi?</b>', HR];
  const up = sig.dir === 1;
  const tf = sig.confTf || TF_LABEL[sig.tf];
  const pumpLabel = sig.trigger.find((t) => /^(Pump|Dump) başlangıcı/.test(t));
  if (pumpLabel) L.push(triggerText(pumpLabel, sig.dir));

  const ev = sig.events || [];
  if (ev.length) {
    L.push(`🎯 <b>Sinyal onay ${ev.length}/4</b> (${tf} grafik):`);
    const icon = { WaveTrend: up ? '🟢' : '🔴', RSI: up ? '📈' : '📉', StochRSI: '🔄', MACD: '📊' };
    for (const e of ev) L.push(`${icon[e.name]} ${esc(e.text)} · <b>${hhmm(e.t)}</b> mumu`);
    const missing = CORE.filter((n) => !ev.some((e) => e.name === n));
    if (missing.length) L.push(`⏳ Henüz onay vermeyen: ${esc(missing.join(', '))}`);
  }
  if (sig.sigBar && !pumpLabel) {
    const b = sig.sigBar;
    L.push(`🕯️ Sinyal mumu <b>${hhmm(b.t)}</b>: ${b.chg >= 0 ? '+' : ''}${b.chg.toFixed(2)}% ${b.chg >= 0 ? 'yeşil' : 'kırmızı'} · hacim ortalamanın ${b.vol.toFixed(1)} katı`);
  }
  // Aynı mumda gerçekleşen diğer olaylar (sinyali tek başına üretmezler, bilgi amaçlı)
  // (çekirdekte zaten yazan WaveTrend/StochRSI/MACD olayları tekrar edilmez)
  const extras = sig.trigger.filter((t) => !t.startsWith('Çoklu onay') && !t.startsWith('WaveTrend') && !t.startsWith('StochRSI') && t !== 'MACD kesişimi' && t !== pumpLabel);
  if (extras.length) {
    L.push('➕ Aynı mumda ayrıca:');
    for (const t of extras) L.push(triggerText(t, sig.dir));
  }
  const sum = ev.length === 4 ? `✅ <b>Sinyal onay 4/4: 4 gösterge birlikte onayladı</b>${extras.length ? ` + ${extras.length} ek olay` : ''}`
    : pumpLabel ? `☝️ Hareket başlıyor; sinyal onay ${ev.length}/4, eksikleri grafikte takip et`
      : `☝️ Sinyal onay ${ev.length}/4, diğer bölümlerle birlikte değerlendir`;
  L.push(`🧭 Özet: ${sum}`);
  return L;
}

// 🚨 SON DAKİKA · ÖNEMLİ HABER (kullanıcı 05.12): kuantum/yapay zekâ şifre tehdidi, Nvidia, büyük hack, FED, savaş vb.
// İkon sinyal yönüne göre: ✅ haber bu yönü destekliyor · ❌ bu yöne ters · ➖ etkisi belirsiz
function sonDakikaSection(sig, long) {
  const L = [`🚨 <b>SON DAKİKA · ÖNEMLİ HABER</b> · son 12 saat`, HR];
  const l = sig.sonDakika || [];
  if (!l.length) { L.push('➖ Piyasayı etkileyecek önemli haber yok'); return L; }
  const hh = (t) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, timeStyle: 'short' }).format(new Date(t));
  let ters = 0, lehte = 0;
  for (const h of l) {
    const r = h.yon * sig.dir; if (r < 0) ters++; else if (r > 0) lehte++;
    L.push(`${r > 0 ? '✅' : r < 0 ? '❌' : '➖'}${h.sert ? '⚠️' : ''} ${hh(h.zaman)} · ${esc(h.tr || h.baslik)}`, `   <i>${esc(h.konu)} · ${esc(h.kaynak)}</i>`);
  }
  L.push('', ters > lehte ? `📌 Önemli haberler ${long ? 'LONG' : 'SHORT'} yönüne ters, dikkat` : lehte > ters ? `📌 Önemli haberler ${long ? 'LONG' : 'SHORT'} yönünü destekliyor` : '📌 Önemli haberlerin yönü karışık');
  return L;
}

const NUMERIC = new Set(['RSI', 'StochRSI', 'CCI', 'CMF', 'EWO', 'Momentum', 'WaveTrend', 'QQE MOD', 'Hacim', 'DynaRange', 'EMA50', 'MA50', 'EMA200', 'MA200']);
// İndikatörler: kategori başlıkları altında ikon + değer + sade anlam, sonunda özet
export function indicatorSection(sig) {
  const L = [];
  const icon = (v) => (v === 1 ? '🟢' : v === -1 ? '🔴' : '⚪');
  const groups = [['mom', '🔁 Momentum ve Güç'], ['trend', '📐 Trend Göstergeleri'], ['flow', '💰 Para ve Hacim Akışı'], ['bench', '🌍 Piyasa Yönü']];
  const total = sig.votes.length;
  const neutral = total - sig.agree - sig.oppose;
  L.push(`🔬 <b>İndikatörler (${sig.confTf || TF_LABEL[sig.tf]})</b> ·✅ ${sig.agree} lehte · ❌ ${sig.oppose} aleyhte · ➖ ${neutral} nötr`, HR);
  for (const [g, title] of groups) {
    const vs = sig.votes.filter((v) => (IND_GROUP[v.name] || 'bench') === g);
    if (!vs.length) continue;
    const ok = vs.filter((v) => v.vote === sig.dir).length;
    if (L.at(-1) !== HR) L.push(''); // çizginin hemen altına boş satır koyma
    L.push(`<b>${title}</b> (${ok}/${vs.length} lehte)`);
    for (const v of vs) {
      const num = NUMERIC.has(v.name) && v.text !== '-' ? v.text.split(' ').pop() : '';
      const val = num ? ` <code>${esc(num)}</code>` : '';
      L.push(`${icon(v.vote)} <b>${esc(v.name)}</b>${val} · ${esc((sig.desc && sig.desc[v.name]) || v.text)}`);
    }
  }
  // Daha sıkı özet (kullanıcı 03.12: DELL 12/20 lehte + momentum 3/8 iken "destekliyor" yazıyordu)
  const side = sig.dir === 1 ? 'LONG' : 'SHORT';
  const share = sig.agree / total;
  const momVs = sig.votes.filter((v) => IND_GROUP[v.name] === 'mom');
  const momOk = momVs.filter((v) => v.vote === sig.dir).length;
  const momWeak = momVs.length > 0 && momOk * 2 < momVs.length;
  // Özet, üstteki işlem skoruyla aynı ölçekte (kullanıcı 03.12: ETH 1sa 12 lehte/5 aleyhte, skor 68 SAT iken "hafif eğilimli" yazıyordu)
  // puan = (lehte + nötr/2) / toplam: 85+ güçlü şekilde destekliyor · 55+ destekliyor · 50–54 kararsız · altı desteklemiyor
  const pts = Math.round((100 * (sig.agree + neutral / 2)) / total);
  void share;
  let sum = pts >= 85 ? `🚀 <b>İndikatörler ${side} yönünü güçlü şekilde destekliyor</b>`
    : pts >= 55 ? `💪 <b>İndikatörler ${side} yönünü destekliyor</b>`
      : pts >= 50 ? `⚖️ İndikatörler kararsız, ${side} yönüne net destek yok`
        : `⚠️ <b>İndikatörler ${side} yönünü desteklemiyor</b>`; // hepsinde yön yazılır (kullanıcı 02.12)
  const warns = [];
  if (momWeak) warns.push(`⚠️ momentum henüz teyit etmiyor (${momOk}/${momVs.length})`);
  L.push('');
  L.push(`🧭 Özet: ${sum}`);
  for (const w of warns) L.push(w);
  return L;
}

// Arkadan gelen onaylar: şu anki renk + beklenen renk
// ör. "QQE MOD şu anda pembe · mavi bekleniyor", "QQE MOD şu anda gri (nötr) · mavi bekleniyor", "DynaRange yeşil oldu"
const QQE_COLOR = { 1: 'mavi', '-1': 'pembe', 0: 'gri (nötr)' };
const DYNA_COLOR = { 1: 'yeşil', '-1': 'kırmızı', 0: 'nötr' };
export function lateText(lt, long) {
  const want = long ? 1 : -1;
  const one = (name, ok, cur, colors) => (ok
    ? `${name} ${colors[want]} oldu`
    : `${name} şu anda ${colors[cur] ?? '?'} · ${colors[want]} bekleniyor`);
  return { q: one('QQE MOD', lt.qqe, lt.qqeBar, QQE_COLOR), dy: one('DynaRange', lt.dyna, lt.dynaSide, DYNA_COLOR) };
}

export function formatSignal(sig, meta) {
  const d = decimals(meta.tickSize, sig.entry);
  const f = (x) => x.toFixed(d);
  const pct = (x) => (((x - sig.entry) / sig.entry) * 100 * sig.dir).toFixed(2);
  const long = sig.dir === 1;
  const stars = '⭐'.repeat(Math.max(1, Math.round(sig.score / 20)));
  const tvSym = `BINANCE:${sig.symbol}.P`;
  const ex = sig.extras || {};

  const lines = [];
  const trName = SYMBOL_NAMES[sig.symbol] ? `-${esc(SYMBOL_NAMES[sig.symbol])}` : '';
  const ign = sig.pump && sig.pump.ign;
  const tfText = ign ? '5dk' : TF_LABEL[sig.tf];
  const head = ign ? (long ? '🚀 <b>PUMP BAŞLIYOR · LONG</b>' : '💣 <b>DUMP BAŞLIYOR · SHORT</b>') : long ? '🟢 <b>LONG</b>' : '🔴 <b>SHORT</b>';
  lines.push(`${head} · <b>#${esc(sig.symbol)}${trName}</b> · ${tfText} · #${GROUP_LABEL[sig.group] || sig.group}`);
  if (ign) {
    if (ign.burst) lines.push(`⚡ <b>1dk HACİM PATLAMASI</b> · hareketin ilk dakikası`);
    lines.push(`⚡ ${ign.burst ? 'Son 1 dk' : 'Son 10 dk'}: <b>${ign.mv >= 0 ? '+' : ''}${ign.mv.toFixed(2)}%</b> · <b>${ign.volX.toFixed(1)}x</b> hacim · ${long ? 'alıcı' : 'satıcı'} <b>%${((long ? ign.taker : 1 - ign.taker) * 100).toFixed(0)}</b>`);
  }
  // Tüm sinyallerde aynı onay formatı: çekirdek 4'lü (WaveTrend, RSI, StochRSI, MACD) + arkadan gelen QQE MOD / DynaRange
  // Supertrend ana sinyalinde onay / yuvarlak / trend uyumu satırları yazılmaz (kullanıcı 02.12)
  const ms = null; // onay / arkadan gelen onay satırları kaldırıldı (kullanıcı 02.12)
  if (ms) {
    const onayTf = sig.confTf || tfText;
    const side = long ? '🟢 AL' : '🔴 SAT';
    const missing = CORE.filter((n) => !ms.core.includes(n));
    lines.push(ms.core.length === 4
      ? `🎯 <b>SİNYAL ONAY ${side} 4/4</b> · ${onayTf} · WaveTrend + RSI + StochRSI + MACD`
      : `🎯 <b>Sinyal onay ${ms.core.length}/4</b> · ${onayTf} · ✅ ${esc(ms.core.join(', ') || '-')} · ⏳ ${esc(missing.join(', '))} bekleniyor`);
    // Kullanıcı grafikte kendisi kontrol eder: şu anki renk ve beklenen renk açıkça yazılır
    const lt = ms.late || {};
    const { q, dy } = lateText(lt, long);
    lines.push(`➕ Arkadan gelen onaylar (${onayTf}):`, `${lt.qqe ? '✅' : '⏳'} ${q}`, `${lt.dyna ? '✅' : '⏳'} ${dy}`);
  }
  if (sig.reversal) {
    const ag = sig.uppers.filter((u) => u.trend === -sig.dir).map((u) => TF_LABEL[u.tf]).join(', ');
    lines.push(`🔄 <b>Trend dönüşü denemesi:</b> ${ag} trendi hâlâ ${long ? 'düşüşte' : 'yükselişte'}, risk yüksek`);
  }
  if (sig.supertrend && !sig.stMain) lines.push(`${long ? '🟢' : '🔴'} <b>SUPERTREND ${long ? 'AL' : 'SAT'}</b> · ${TF_LABEL[sig.tf]} mum kapanışı`);
  if (false && sig.wtDot && sig.wtDot.dir) { // WaveTrend yuvarlak satırı kaldırıldı (kullanıcı 02.12)
    const d0 = sig.wtDot;
    const when = d0.barsAgo === 0 ? 'bu mumda' : `${d0.barsAgo} mum önce`;
    lines.push(`${d0.dir === 1 ? '🟢 <b>WaveTrend yeşil yuvarlak (LONG)</b>' : '🔴 <b>WaveTrend kırmızı yuvarlak (SHORT)</b>'} · ${sig.wtTf || TF_LABEL[sig.tf]} · ${when} · seviye ${d0.level.toFixed(0)}`);
  }
  const grade = sig.strongConf && sig.score < 75 ? '🎯 Güçlü çoklu onay (trend puanı düşük, erken giriş)' : ign ?(sig.score >= 65 ? '💪 Trend ve göstergeler hareketi destekliyor' : sig.score >= 50 ? '👍 Kısmen destekleniyor' : '⚠️ Trend ve göstergeler zayıf, küçük pozisyon') : sig.score >= 85 ? '💎 Çok güçlü sinyal' : sig.score >= 75 ? '💪 Güçlü sinyal' : sig.score >= 65 ? '👍 Orta güçte sinyal' : '⚠️ Zayıf sinyal';
  if (true) { // Güven Skoru / yuvarlak / onay 4/4 satırları kaldırıldı (kullanıcı 02.12); işlem skoru en üstte
    // özetteki "SUPERTREND AL/SAT · mum kapanışı" satırı yeterli
  } else if (sig.dotSig) {
    // Yuvarlak modu: sinyal yuvarlak çıktığı an gider; diğer onaylar yukarıdaki "Sinyal onay N/4" satırında
    lines.push(`${long ? '🟢' : '🔴'} <b>YUVARLAK SİNYALİ</b> → WaveTrend ${long ? 'yeşil' : 'kırmızı'} yuvarlak çıktı, onaylar: ${sig.mstat?.core.length ?? '-'}/4`);
    lines.push(`📉 Trend uyumu: ${sig.score}/100 → ${sig.score < 40 ? 'trend henüz ters, dipten/tepeden dönüş denemesi' : sig.score < 65 ? 'trend kısmen destekliyor' : 'trend destekliyor'}`);
  } else if (sig.fullConf && sig.score < 75) {
    // Çekirdek 4/4: asıl güç göstergelerin birlikte dönmesi; trend puanı ayrıca bilgi olarak
    lines.push(`🎯 <b>SİNYAL ONAY 4/4</b> ⭐⭐⭐⭐⭐ → WaveTrend yuvarlak + RSI + StochRSI + MACD birlikte`);
    lines.push(`📉 Trend uyumu: ${sig.score}/100 → ${sig.score < 40 ? 'trend henüz ters, dipten/tepeden dönüş denemesi' : 'trend kısmen destekliyor'}`);
  } else lines.push(`🎯 <b>Güven Skoru: ${sig.score}/100</b> ${stars} → ${grade}`);
  if (lines.length > 1) lines.push('');
  // İşlem planı (kullanıcı 02.12): skor varsa detayda "İşlem skoru" satırının hemen altında, yoksa burada
  const plan = ign ? ignitionPlan(sig, f, pct, long) : standardPlan(sig, f, pct, long);
  if (!sig.trade) lines.push(...plan, '');
  if (sig.avci) lines.push(...avciSection(sig, long, f, meta), ''); // AVCI bölümü: Hacim ve Para Akışı'nın üstünde (kullanıcı 05.12)
  if (sig.avci?.bilgi?.harita) { const lh = liqSection(sig, long, f); if (lh.length) lines.push(...lh, ''); }
  lines.push(...volumeSection(sig, meta, ex));
  lines.push('');
  lines.push(...trendSection(sig));
  lines.push('');
  lines.push(...indicatorSection(sig));
  lines.push('');
  if (sig.sonDakika) lines.push(...sonDakikaSection(sig, long), ''); // İndikatörler'in altında (kullanıcı 05.12)
  // "Sinyali Ne Tetikledi?" bölümü kullanıcı isteğiyle kaldırıldı (01.12 22:50); triggerSection() duruyor, gerekirse geri eklenir
  const time = new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  // tr.tradingview.com → Türkçe arayüz; interval → sinyalin zaman dilimi (15 / 60 / 240 dk)
  const tvInterval = ign ? '5' : { '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' }[sig.tf] || '60';
  lines.push(`🕒 ${time} · 📈 <a href="https://tr.tradingview.com/chart/?symbol=${encodeURIComponent(tvSym)}&amp;interval=${tvInterval}">Grafiği ${tfText} TradingView'da aç</a>`);
  lines.push('<i>Yatırım tavsiyesi değildir. Kaldıraçlı işlemde risk yönetimi sizin sorumluluğunuzdadır.</i>');

  // Kısa görünüm (kullanıcı 02.12): kanalda sadece özet görünür, detay dokununca açılan bölümde
  const short = [];
  // En başta, dikkat çeken işlem skoru (geçmiş testle ağırlıklandırılmış, analyze.js tradeScore)
  if (sig.trade) {
    const t = sig.trade.total;
    // Etiket yönle birlikte, 4 seviye (kullanıcı 03.12: TrendFlex trend göstergesi, "zayıf" etiketi olmaz):
    // 85+ ÇOK GÜÇLÜ AL · 70+ GÜÇLÜ AL · 55+ AL · 50–54 NÖTR · 50 altı ZAYIF AL (SHORT'ta SAT; kullanıcı 03.12, hepsi gönderilir)
    const side = long ? 'AL' : 'SAT';
    // İkon ve çubuk yönle: AL yeşil, SAT kırmızı (kullanıcı 03.12)
    const dot = long ? '🟢' : '🔴', bar = long ? '🟩' : '🟥';
    const [icon, label, sq] = t >= 85 ? [`${dot}💎`, `ÇOK GÜÇLÜ ${side}`, bar] : t >= 70 ? [`${dot}💪`, `GÜÇLÜ ${side}`, bar] : t >= 55 ? [dot, side, bar]
      : t >= 50 ? ['⚪', 'NÖTR', '⬛'] : [`${dot}⚠️`, `ZAYIF ${side}`, bar];
    const filled = Math.round(t / 10);
    // İşlem skoru bölümü (skor satırı + çubuk) mesajdan kaldırıldı (kullanıcı 04.12)
    void icon; void label; void sq; void filled;
    // Detay: her bileşenin puanı (✅ lehte · ➖ nötr, yarım puan · ❌ aleyhte)
    const up = sig.uppers || [];
    const label2 = (k) => (k === 'Üst trend 1' && up[0] ? `${TF_LABEL[up[0].tf] || up[0].tf} trendi` : k === 'Üst trend 2' ? (up[1] ? `${TF_LABEL[up[1].tf] || up[1].tf} trendi` : `${TF_LABEL[up[0]?.tf] || 'üst'} trendi (2)`) : k === 'BTC yönü' && sig.benchName && sig.benchName !== 'BTC' ? `${sig.benchName} yönü` : k === 'Kendi trendi' ? `${tfText} trendi` : k === 'Çekirdek onay' ? `Çekirdek onay (WaveTrend + RSI + StochRSI + MACD ${sig.mstat?.core.length ?? '-'}/4)` : k);
    const fmtP = (x) => (Number.isInteger(x) ? x : x.toFixed(1));
    // "Skor detayı" bölümü mesajdan kaldırıldı (kullanıcı 03.12); skor ve etiket üstte kalır, İndikatörler bölümü aynen durur
    void label2; void fmtP;
    lines.splice(1, 0, ...plan, '');
  }
  short.push(lines[0]);
  // Pump/dump özet satırı (işlem planı detayın başına eklendiği için sırayla değil içerikle bulunur)
  if (ign) { const il = lines.find((x) => x.startsWith('⚡ Son')); if (il) short.push(il); }
  const core = sig.mstat ? `onay ${sig.mstat.core.length}/4` : '';
  short.push(sig.src === 'av'
    ? `${long ? '🟢' : '🔴'} <b>AVCI ${long ? 'AL' : 'SAT'}</b> · ${avciTier(sig.avci.q)} · ${tfText} mum kapanışı`
    : sig.src === 'bx'
    ? `${long ? '🟢' : '🔴'} <b>B-XTRENDER ${long ? 'AL · yeşil nokta' : 'SAT · kırmızı nokta'}</b> · ${tfText} mum kapanışı`
    : sig.src === 'ax'
    ? `${long ? '🟢' : '🔴'} <b>MYTECI APEX ${long ? 'AL' : 'SAT'}</b> · ${tfText} mum kapanışı`
    : sig.src === 'tf'
    ? `${long ? '🟢' : '🔴'} <b>TRENDFLEX ${long ? 'AL' : 'SAT'}</b> · ${tfText} mum kapanışı`
    : sig.src === 'ssl'
    ? `${long ? '🟢' : '🔴'} <b>SSL HYBRID ${long ? 'AL' : 'SAT'}</b> · ${tfText} mum kapanışı`
    : sig.stMain
    ? `${long ? '🟢' : '🔴'} <b>SUPERTREND ${long ? 'AL' : 'SAT'}</b> · ${tfText} mum kapanışı`
    : null);
  if (short[short.length - 1] == null) short.pop();
  const tp1 = sig.tps[0];
  // Sıra (kullanıcı 02.12): Giriş · TP1 · Stop
  short.push(`💰 Giriş <code>${f(sig.entry)}</code>` + (tp1 != null ? ` · 1️⃣ TP1 <code>${f(tp1)}</code> (+${pct(tp1)}%)` : '') +
    ` · 🛑 Stop <code>${f(sig.sl)}</code> (-${sig.stopPct.toFixed(2)}%)`);
  return `${short.join('\n')}\n<blockquote expandable>📋 <b>Detay</b>\n${lines.slice(1).join('\n')}</blockquote>`;
}

// General AVCI kademesi: modelin tüm setuplar içindeki sırası (en iyi %1 / %1-2 / %2-5)
const avciTier = (q) => (q <= 1 ? '💎 ÇOK GÜÇLÜ' : q <= 2 ? '💪 GÜÇLÜ' : '✅ SETUP');
// General AVCI bölümü: modelin gördüğü öne çıkan durumlar + modele henüz giremeyen vadeli veriler ve haberler (bilgi/uyarı)
function avciSection(sig, long, fp = (x) => String(x), meta = null) {
  const a = sig.avci; const b = a.bilgi || {}; const side = long ? 'LONG' : 'SHORT';
  const out = [a.kaynak === 'masa' ? '🤝 <b>AJANLAR MASASI</b>' : '🧠 <b>AVCI</b>', HR];
  if (a.kaynak !== 'masa') out.push(a.kaynak === 'ssl' ? `📍 <b>SSL Hybrid ${long ? 'BUY' : 'SELL'}</b> sinyali · avcı en iyilerden seçti: olasılık <b>%${(a.p * 100).toFixed(0)}</b> · tüm coinler arasında en iyi <b>%${a.q}</b>` : a.kaynak === 'islem' ? `🎯 Setup olasılığı <b>%${(a.p * 100).toFixed(0)}</b> · 🧩 <b>İşlem ajanı buldu</b> (avcının havuzu dışında)` : `🎯 Setup olasılığı <b>%${(a.p * 100).toFixed(0)}</b> · tüm coinler arasında en iyi <b>%${a.q}</b> · ${avciTier(a.q)}`);
  if (a.masa) {
    const M = a.masa; const isr = (x) => (x === 1 ? '✅' : x === -1 ? '❌' : '➖');
    const SETUP_AD = { dip: long ? 'dipten dönüş' : 'tepeden dönüş', geri_cekilme: 'trend içi geri çekilme', kirilim: long ? 'yükseliş kırılımı' : 'düşüş kırılımı', kovalama: 'geç kalınmış kovalama (güçlü momentum)' };
    out.push(a.kaynak === 'masa' ? `🤝 Ajanlar: <b>${M.onay} onay / ${M.red} red</b> <i>(bilgi, sinyali elemez)</i>` : `🤝 <b>Ajanlar masası onayladı</b> · ${M.onay} onay / ${M.red} red · <i>${esc(M.kural)}</i>`);
    out.push(`📈 Trend ${isr(M.o.trend)} · 🌍 Makro ${isr(M.o.makro)} · 🐋 Balina ${isr(M.o.balina)} · 💧 Likidasyon ${isr(M.o.likidasyon)} · 🔊 Hacim ${isr(M.o.hacim)} · 📰 Haber ${isr(M.o.haber)} · 📊 Teknik ${isr(M.o.teknik)}`);
    if (M.teknik != null) { const t = M.teknik; const ad = t > 0.5 ? 'GÜÇLÜ AL' : t > 0.2 ? 'AL' : t < -0.5 ? 'GÜÇLÜ SAT' : t < -0.2 ? 'SAT' : 'NÖTR';
      out.push(`📊 Teknik ajan (tüm göstergeler, TradingView derecelendirmesi gibi): <b>${long ? ad : ad.replace('AL', 'X').replace('SAT', 'AL').replace('X', 'SAT')}</b> · ${side} yönüne ${t > 0.2 ? 'uygun' : t < -0.2 ? 'ters' : 'nötr'} (${t >= 0 ? '+' : ''}${t.toFixed(2)})`); }
    // likidasyon ajanı satırı 💧 LİKİDASYON HARİTASI bölümünde (kullanıcı 05.12)
    // işlem ajanı masadan kaldırıldı (kullanıcı 05.12)
    if (M.veto.length) out.push(`⚠️ ${esc(M.veto.join(' · '))}`);
  }
  const n = (x, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d);
  if (b.balinaLS != null && b.kalabalikLS != null) {
    const bal = b.balinaLS > 1 ? 'long ağırlıklı' : 'short ağırlıklı', kal = b.kalabalikLS > 1 ? 'long ağırlıklı' : 'short ağırlıklı';
    const ters = (b.balinaLS > 1) !== (b.kalabalikLS > 1);
    out.push(`🐋 Büyük oyuncular L/S <b>${b.balinaLS.toFixed(2)}</b> (${bal}) · kalabalık ${b.kalabalikLS.toFixed(2)} (${kal})${ters ? ' · ⚠️ balinalar kalabalığın tersinde' : ''}`);
  }
  if (b.oi24 != null) {
    // Açık pozisyon yorumu (kullanıcı 05.12: "açıklamasını sonuç yaz"): açık pozisyon + fiyat değişimi birlikte
    const oi = b.oi24, fy = Number.isFinite(meta?.changePct) ? meta.changePct : b.fiyat24 ?? 0; let yorum; // fiyat: mesajdaki 24s değişimle aynı
    if (Math.abs(oi) < 2) yorum = 'pozisyonlarda belirgin değişiklik yok, piyasa bekliyor';
    else if (oi < 0 && fy < 0) yorum = `long pozisyonlar kapanıyor / likide oluyor (fiyat ${n(fy, 1)}%) → düşüş yeni short'la değil long tasfiyesiyle, satış baskısı azalabilir${long ? ' · LONG için dönüş fırsatı olabilir' : ' · SHORT için düşüşün gücü azalıyor'}`;
    else if (oi < 0) yorum = `short pozisyonlar kapanıyor (fiyat ${n(fy, 1)}%) → yükseliş yeni parayla değil short kapanışıyla, kalıcılığı zayıf olabilir${long ? ' · LONG için dikkat' : ' · SHORT için dönüş fırsatı olabilir'}`;
    else if (fy >= 0) yorum = `yeni long pozisyonlar açılıyor (fiyat ${n(fy, 1)}%) → yükselişe yeni para giriyor, yükseliş güçlü${long ? ' · LONG yönünü destekliyor' : ' · SHORT için ters'}`;
    else yorum = `yeni short pozisyonlar açılıyor (fiyat ${n(fy, 1)}%) → düşüşe yeni para giriyor, düşüş güçlü${long ? ' · LONG için ters' : ' · SHORT yönünü destekliyor'}`;
    out.push(`📊 Açık pozisyon 24 saatte ${n(oi, 1)}% → ${yorum}`);
  }
  // Likidasyon haritası ayrı bölümde (kullanıcı 05.12 akşam: "likidasyon haritası diye bir bölüm aç") → liqSection
  // 📰 Haber ajanı: özet + başlıklar (lehte ✅ / aleyhte ❌ / nötr ➖, sert haber ⚠️)
  const HO = a.haberOzet;
  if (HO) { const c = HO.coin, p = HO.piyasa; const v = a.masa?.o?.haber;
    out.push(`📰 Haber ajanı: ${v === 1 ? '✅' : v === -1 ? '❌' : '➖'} ${c.toplam ? `coine özel ${c.toplam} haber (${c.olumlu} olumlu / ${c.olumsuz} olumsuz)` : 'coine özel haber yok (son 24 saat)'} · piyasa geneli ${p.olumlu} olumlu / ${p.olumsuz} olumsuz → ${v === 1 ? side + ' yönüne uygun' : v === -1 ? side + ' yönüne ters' : 'yön vermiyor'}`); }
  for (const h of b.haber || []) { const y = (h.yon || 0) * (long ? 1 : -1); out.push(`${h.sert ? '⚠️' : y > 0 ? '✅' : y < 0 ? '❌' : '➖'} ${esc((h.baslik_tr || h.baslik).slice(0, 140))} <i>(${esc(h.kaynak)})</i>`); }
  return out;
}

// 💧 LİKİDASYON HARİTASI bölümü (kullanıcı 05.12, Coinglass ısı haritası gibi): kilit seviyeler yukarı (short) / aşağı (long), toplamlar, uyum
// Kaynak: Binance açık pozisyon geçmişinden tahmini harita (10x/25x/50x/100x kaldıraçla açılan pozisyonların likidasyon fiyatları)
function liqSection(sig, long, fp = (x) => String(x)) {
  const b = sig.avci.bilgi; const H = b.harita; const side = long ? 'LONG' : 'SHORT'; const out = [];
  if (!H || H.ustUsd + H.altUsd <= 0) return out;
  const usd = (x) => (x >= 1e9 ? (x / 1e9).toFixed(1) + 'B$' : x >= 1e6 ? (x / 1e6).toFixed(1) + 'M$' : (x / 1e3).toFixed(0) + 'K$');
  const mx = Math.max(...H.ustKilit.map((x) => x.usd), ...H.altKilit.map((x) => x.usd));
  const bar = (x) => { const n = Math.max(1, Math.round((x / mx) * 8)); return '▰'.repeat(n) + '▱'.repeat(8 - n); };
  const E = sig.entry || H.fiyat; const yp = (x) => { const p = (x.fiyat / E - 1) * 100; return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`; }; // yüzdeler giriş fiyatına göre
  const satir = (x, ik) => `${ik} <code>${fp(x.fiyat)}</code> ${bar(x.usd)} <b>${usd(x.usd)}</b> ${yp(x)}`;
  const tum = H.ustUsd + H.altUsd; const enb = [...H.ustKilit, ...H.altKilit].sort((x, y) => y.usd - x.usd)[0];
  out.push('💧 <b>LİKİDASYON HARİTASI</b> · 24 saat', HR);
  // Likidasyon ajanı bu bölümde (kullanıcı 05.12: "ajanı buraya ata")
  const LK = sig.avci.masa?.likidasyon;
  if (LK) {
    const ters = long ? 'alttaki long' : 'üstteki short', hedef = long ? 'üstte short' : 'altta long';
    const g = `giriş likidasyon bölgesinde (${ters} likidasyonlarının %${Math.round(LK.supurme * 100)}'i son 4 saatte süpürüldü)`, h = `hedefte likidasyon var (${hedef} likidasyonları ağır)`;
    out.push(`🤖 Likidasyon ajanı: ${LK.oy === 1 ? '✅' : '➖'} ${LK.durum === 'ikisi' ? g + ' + ' + h : LK.durum === 'giris' ? g : LK.durum === 'hedef' ? h : 'belirgin likidasyon durumu yok'}`);
  }
  for (const [ad, L] of [['24 saat', H]]) { // sadece 24 saat (kullanıcı 05.12: 7 günlük kaldırıldı)
    if (!L || L.ustUsd + L.altUsd <= 0) continue;
    const yukari = L.ustUsd > L.altUsd * 1.3, asagi = L.altUsd > L.ustUsd * 1.3;
    out.push(`🧭 ${ad}: ${yukari ? (long ? `✅ <b>${side} haritaya uyumlu</b> · üstte short likidasyonları ağır` : `⚠️ <b>${side} haritaya ters</b> · üstte short likidasyonları ağır`)
      : asagi ? (!long ? `✅ <b>${side} haritaya uyumlu</b> · altta long likidasyonları ağır` : `⚠️ <b>${side} haritaya ters</b> · altta long likidasyonları ağır`)
        : '↕️ <b>İki yönlü</b> · üstte ve altta benzer yığın, fiyat önce yakın olanı alabilir'}`);
  }
  out.push('🔴 <b>Yukarı · short likidasyonları</b>', ...H.ustKilit.map((x) => satir(x, '🟥')),
    `➖ Giriş <code>${fp(E)}</code>`, '🟢 <b>Aşağı · long likidasyonları</b>', ...H.altKilit.map((x) => satir(x, '🟩')),
    `📊 Toplam <b>${usd(tum)}</b> · 🟢 Long (altta) ${usd(H.altUsd)} %${Math.round((100 * H.altUsd) / tum)} · 🔴 Short (üstte) ${usd(H.ustUsd)} %${Math.round((100 * H.ustUsd) / tum)}`);
  if (enb) out.push(`🎯 En büyük tek seviye: <code>${fp(enb.fiyat)}</code> ${usd(enb.usd)} (${yp(enb)})`);
  out.push('<i>Binance açık pozisyon geçmişinden tahmini harita</i>');
  return out;
}

const NUMS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];

// Erken pump/dump: hareket başlarken HEMEN giriş planı
function ignitionPlan(sig, f, pct, long) {
  const g = sig.pump.ign;
  const L = [];
  L.push(`🧾 <b>Hemen Giriş Planı (${long ? 'LONG' : 'SHORT'})</b>`, HR);
  L.push(`💰 Giriş: <code>${f(sig.entry)}</code> · şimdi (piyasa emri)`);
  L.push(`🏃 En fazla <code>${f(g.chaseLimit)}</code> seviyesine kadar gir; fiyat bunu geçtiyse geç kaldın, girme`);
  L.push(`📍 Kırılan seviye: <code>${f(g.breakLevel)}</code> (${g.burst ? '1 saatlik' : '2 saatlik'} ${long ? 'zirve' : 'dip'})`);
  const lv = sig.lv;
  const notes = ['ilk kâr al, stopu girişe çek', 'kârın bir kısmını daha al', 'ana hedef'];
  sig.tps.forEach((tp, i) => L.push(`${NUMS[i] || '✅'} TP${i + 1}: <code>${f(tp)}</code> <b>(+${pct(tp)}%)</b>${lv ? ` · ${esc(lv.tpLabels[i])}` : notes[i] ? ` · ${notes[i]}` : ''}`));
  // Stop TP'lerden sonra; Risk/Ödül ve kaldıraç satırı kaldırıldı (kullanıcı 02.12)
  L.push(`🛑 Stop: <code>${f(sig.sl)}</code> <b>(-${sig.stopPct.toFixed(2)}%)</b> · ${lv ? `${esc(lv.slLabel)} ${long ? 'altı' : 'üstü'}` : `kırılan seviyenin ${long ? 'altı' : 'üstü'}`}; fiyat geri dönerse hareket başarısız`);
  L.push('⏱️ Sinyal ~15 dk geçerli. Ani hareketlerde fitil sık olur; stopu mutlaka koy.');
  return L;
}

// Supertrend orijinal yöntem: dönüşte gir, ters dönüşte çık; stop çizginin kendisi (her mum fiyatı takip eder)
function supertrendPlan(sig, f, long, tfText) {
  return ['🧾 <b>İşlem Planı (Supertrend)</b>', HR,
    `💰 Giriş: <code>${f(sig.entry)}</code> · ${tfText} mum kapanışı`,
    `🛑 Stop: Supertrend çizgisi <code>${f(sig.sl)}</code> <b>(-${sig.stopPct.toFixed(2)}%)</b> · çizgi her mumda fiyatı takip eder (iz süren stop)`,
    `🔄 Çıkış: ${tfText} mumu çizginin ${long ? 'altında' : 'üstünde'} kapanıp Supertrend ${long ? 'SAT' : 'AL'}'a dönünce · komutan sinyalin altına yazar`,
    '🎯 Sabit TP yok: trend sürdükçe pozisyonda kalınır. Kazanma oranı ~%40; kâr az sayıda büyük trendden gelir.',
    `🔧 Önerilen maks. kaldıraç: <b>${sig.leverage}x</b> → stopta teminatın yaklaşık %${(sig.stopPct * sig.leverage).toFixed(0)} kadarı gider`];
}

function standardPlan(sig, f, pct, long) {
  const lines = [];
  lines.push('🧾 <b>İşlem Planı</b>', HR);
  lines.push(`💰 Giriş: <code>${f(sig.entry)}</code> · şu anki fiyat`);
  const lv = sig.lv;
  if (lv?.pull) lines.push(`📍 Geri çekilme girişi: <code>${f(lv.pull.p)}</code> (${long ? '-' : '+'}${(Math.abs(lv.pull.p - sig.entry) / sig.entry * 100).toFixed(2)}%) · ${esc(lv.pull.label)}`);
  if (lv?.warn) lines.push(lv.warn.inside
    ? `⚠️ Fiyat şu an ${esc(lv.warn.label)} bölgesinin içinde (kenarı <code>${f(lv.warn.p)}</code>); bölgeyi geçmeden hareket zor`
    : `⚠️ Hemen önde ${esc(lv.warn.label)}: <code>${f(lv.warn.p)}</code> (${(Math.abs(lv.warn.p - sig.entry) / sig.entry * 100).toFixed(2)}%)`);
  const tpNote = ['ilk kâr al, stopu girişe çek', 'kârın bir kısmını daha al', 'ana hedef'];
  const nums = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
  sig.tps.forEach((tp, i) => lines.push(`${nums[i] || '✅'} TP${i + 1}: <code>${f(tp)}</code> <b>(+${pct(tp)}%)</b>${lv ? ` · ${esc(lv.tpLabels[i])}` : tpNote[i] && sig.tps.length === 3 ? ` · ${tpNote[i]}` : ''}`));
  lines.push(`🛑 Stop: <code>${f(sig.sl)}</code> <b>(-${sig.stopPct.toFixed(2)}%)</b> · ${lv ? `${esc(lv.slLabel)} ${long ? 'altı' : 'üstü'}` : `son 10 mumun ${long ? 'dibinin altı' : 'tepesinin üstü'}`}`);
  // Risk/Ödül ve kaldıraç satırları kullanıcı isteğiyle kaldırıldı (02.12)
  return lines;
}

// Kanal erişim kontrolü (mesaj atmadan): kanal adını döner, erişim yoksa null
export async function chatTitle(chatId) {
  if (!config.telegramToken) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${config.telegramToken}/getChat?chat_id=${encodeURIComponent(chatId)}`, { signal: AbortSignal.timeout(15000) });
    // Yoğun kanalda Telegram hız sınırı (429) verir: kanal erişilebilir, sadece meşgul (01.12 23:59 yanlış alarm)
    if (res.status === 429) return '⏳ meşgul (hız sınırı), erişilebilir';
    const j = await res.json();
    return j.ok ? `✅ ${esc(j.result.title)}` : null;
  } catch { return null; }
}

// Sinyalin gideceği kanal: BTC/ETH → BTC-ETH kanalı, diğerleri grubunun kanalı
// BTC/ETH → kendi kanalı · 1sa → "SORBOT 1sa Sinyal" · 4sa → "SORBOT 4sa Sinyal" (03.12) · 15dk ve 5dk pump/dump → "SORBOT 15dk Sinyal"
export function channelFor(sig) {
  const tf = sig.pump ? '5m' : sig.tf;
  // BTC/ETH (03.12): 1sa → "SORBOT BTC-ETH 1sa", 4sa → "SORBOT BTC-ETH 4sa", 15dk/5dk → "SORBOT BTC-ETH 15dk"; yeni kanal bulunana kadar 15dk kanalına
  if (['BTCUSDT', 'ETHUSDT'].includes(sig.symbol)) {
    const k = tf === '4h' ? 'BE4' : tf === '1h' ? 'BE1' : 'BTCETH';
    return config.channels[k] || config.channels.BTCETH || config.telegramChatId;
  }
  // 4sa kanalı henüz bulunamadıysa 1sa kanalına (sinyal kaybolmasın)
  if (tf === '4h') return config.channels.H4 || config.channels.H1H4 || config.telegramChatId;
  const key = tf === '1h' ? 'H1H4' : 'M15';
  return config.channels[key] || config.telegramChatId; // kanal henüz bulunamadıysa ana sohbete (sinyal kaybolmasın)
}

// ---------- Sinyal butonları: Grafik · Claude'a sor · Binance'te işleme gir ----------
// Butonlar sadece bağlantı açar: Claude'a sor → Claude'da sinyal bilgisiyle hazır soru açılır (karar birlikte verilir),
// Binance → ilgili vadeli işlem ekranı açılır; emri kullanıcı kendisi girer. Bot hiçbir emir göndermez.
const n2 = (x) => (x >= 1000 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5));
// Claude'a sor (kullanıcı 05.12: "şu anki sistemle güncelle"): TrendFlex / SSL Hybrid sinyali + ajanlar masası + likidasyon haritası +
// vadeli veriler + göstergeler + haber ajanı + son dakika. Önemli bilgi başta: bağlantı uzunsa sondan (yöntem satırından önceki) satırlar atılır.
export function claudePrompt(sig) {
  const long = sig.dir === 1; const side = long ? 'LONG' : 'SHORT';
  const tf = sig.pump ? '5dk' : TF_LABEL[sig.tf];
  const sys = sig.pump ? (long ? 'PUMP BAŞLIYOR' : 'DUMP BAŞLIYOR') : sig.src === 'ssl' ? `SSL Hybrid ${long ? 'BUY' : 'SELL'}` : sig.src === 'tf' ? `TrendFlex ${long ? 'AL' : 'SAT'}` : 'SORBOT';
  const pc = (x) => `${(((x - sig.entry) / sig.entry) * 100 * sig.dir).toFixed(2)}%`;
  const isr = (x) => (x === 1 ? '+' : x === -1 ? '-' : '0');
  const usd = (x) => (x >= 1e9 ? (x / 1e9).toFixed(1) + 'B$' : x >= 1e6 ? (x / 1e6).toFixed(1) + 'M$' : (x / 1e3).toFixed(0) + 'K$');
  const L = [];
  L.push('SORBOT sinyalini değerlendir: GİR / BEKLE / GİRME, kısa gerekçe, riskler ve önemli seviyeler. İşlemi kendim açacağım.');
  if (sig.src === 'ssl') L.push(`Asıl soru: bu SSL ${long ? 'BUY' : 'SELL'} gerçek ${long ? 'dip' : 'tepe'} dönüşü mü, yalancı dönüş mü?`);
  else if (sig.src === 'tf') L.push(`Asıl soru: TrendFlex ${long ? 'AL' : 'SAT'} yeni ${long ? 'yükseliş' : 'düşüş'} trendinin başı mı, geç mi kalındı?`);
  L.push(`Sinyal: ${sys} → ${side} ${sig.symbol} · ${tf} · ${new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date())}`);
  L.push(`Giriş ${n2(sig.entry)} · Stop ${n2(sig.sl)} (-${sig.stopPct.toFixed(2)}%) · ${sig.tps.map((t, i) => `TP${i + 1} ${n2(t)} (+${pc(t)})`).join(' · ')}`);
  if (sig.trade) L.push(`İşlem skoru ${sig.trade.total}/100`);
  const tr = (t) => (t === 1 ? 'yükseliş' : t === -1 ? 'düşüş' : 'yatay');
  if (sig.trends) L.push(`Trend: ${TREND_TFS.map((t) => `${TF_LABEL[t]} ${tr(sig.trends[t])}`).join(', ')}${sig.reversal ? ' (trend dönüşü denemesi)' : ''}`);
  const a = sig.avci; const M = a?.masa; const b = a?.bilgi || {};
  if (M) L.push(`Ajanlar ${M.onay} onay/${M.red} red: trend${isr(M.o.trend)} makro${isr(M.o.makro)} balina${isr(M.o.balina)} likidasyon${isr(M.o.likidasyon)} hacim${isr(M.o.hacim)} haber${isr(M.o.haber)} teknik${isr(M.o.teknik)}${M.veto?.length ? ' · uyarı: ' + M.veto.join(', ') : ''}`);
  const H = b.harita;
  if (H && H.ustUsd + H.altUsd > 0) {
    const yon = H.ustUsd > H.altUsd * 1.3 ? 'üstte short ağır' : H.altUsd > H.ustUsd * 1.3 ? 'altta long ağır' : 'iki yönlü';
    const enb = (l) => [...l].sort((x, y) => y.usd - x.usd).slice(0, 1).map((x) => `${n2(x.fiyat)} ${usd(x.usd)}`).join(', ');
    L.push(`Likidasyon 24s: ${yon} · üst ${usd(H.ustUsd)} (en büyük ${enb(H.ustKilit)}) · alt ${usd(H.altUsd)} (en büyük ${enb(H.altKilit)})${M?.likidasyon?.durum ? ' · ajan: ' + M.likidasyon.durum : ''}`);
  }
  const ex = sig.extras || {}; const fx = [];
  if (b.oi24 != null) fx.push(`OI 24s ${b.oi24 >= 0 ? '+' : ''}${b.oi24.toFixed(1)}%`);
  if (b.balinaLS != null) fx.push(`balina L/S ${b.balinaLS.toFixed(2)}`);
  if (b.kalabalikLS != null) fx.push(`kalabalık ${b.kalabalikLS.toFixed(2)}`); else if (ex.longShort != null) fx.push(`L/S ${ex.longShort.toFixed(2)}`);
  if (ex.funding != null) fx.push(`fonlama ${(ex.funding * 100).toFixed(4)}%`);
  fx.push(`hacim ${(sig.volRatio ?? 0).toFixed(1)}x`, `taker %${((sig.takerBuy ?? 0.5) * 100).toFixed(0)}`);
  L.push(`Vadeli: ${fx.join(' · ')}`);
  const v = (n) => sig.votes?.find((x) => x.name === n);
  const pick = ['RSI', 'MACD', 'QQE MOD', 'EMA200', 'Supertrend'].map((n) => v(n)).filter(Boolean);
  if (sig.votes) L.push(`Göstergeler: ${sig.agree} lehte / ${sig.oppose} aleyhte${pick.length ? ' · ' + pick.map((x) => `${x.name} ${x.vote === 1 ? 'AL' : x.vote === -1 ? 'SAT' : 'NÖTR'}`).join(', ') : ''}`);
  const HO = a?.haberOzet;
  const sd = (sig.sonDakika || []).slice(0, 3).map((h) => `${h.konu.split(' ')[0]}${h.yon > 0 ? '+' : h.yon < 0 ? '-' : '0'}`);
  if (HO || sd.length) L.push(`Haber: ${HO ? `coin ${HO.coin.olumlu}+/${HO.coin.olumsuz}- · piyasa ${HO.piyasa.olumlu}+/${HO.piyasa.olumsuz}-` : ''}${sd.length ? ` · son dakika ${sd.join(' ')}` : ''}`);
  // Sinyal türüne göre yöntem (kullanıcı 05.12: "ssl ise ona göre, trendflex ise ona göre")
  L.push(sig.src === 'ssl'
    ? 'Sistem: SSL Hybrid BUY/SELL = tepe/dip dönüş sinyali, çok sinyal verir, elenmeden gelir. Ajanlar ve harita sadece bilgi.'
    : sig.src === 'tf'
      ? 'Sistem: TrendFlex AL/SAT = trend başlangıcı göstergesi (hassasiyet 4), elenmeden gelir. Ajanlar ve harita sadece bilgi.'
      : 'Sistem: SORBOT sinyali. Ajanlar ve harita sadece bilgi.');
  return L.join('\n');
}

export function signalButtons(sig) {
  const tfi = sig.pump ? '5' : { '5m': '5', '15m': '15', '1h': '60', '4h': '240' }[sig.tf] || '60';
  const chart = `https://tr.tradingview.com/chart/?symbol=${encodeURIComponent(`BINANCE:${sig.symbol}.P`)}&interval=${tfi}`;
  // Telegram buton bağlantısını kısa tut: sığmazsa sondan satır atılır (en önemli bilgiler başta)
  const lines = claudePrompt(sig).split('\n');
  let claude = `https://claude.ai/new?q=${encodeURIComponent(lines.join('\n'))}`;
  while (claude.length > 2000 && lines.length > 4) {
    lines.splice(lines.length - 2, 1);
    claude = `https://claude.ai/new?q=${encodeURIComponent(lines.join('\n'))}`;
  }
  // Dil kodu yok: uygulama bağlantısı (app link) dilsiz adresi daha iyi tanıyor; site dili kendisi seçer
  const binance = `https://www.binance.com/futures/${sig.symbol}`;
  return [
    [{ text: '📈 Grafiği aç', url: chart }, { text: "🤖 Claude'a sor", url: claude }],
    [{ text: "💹 Binance'te işleme gir", url: binance }],
  ];
}

// Mesajı gönderir, Telegram mesaj numarasını döner (komutan takip mesajlarını bu mesajın altına cevap olarak yazar).
// replyTo: cevap verilecek mesaj numarası (opsiyonel) · buttons: mesajın altındaki bağlantı butonları (opsiyonel)
export async function send(text, chatId = config.telegramChatId, replyTo = null, buttons = null) {
  if (config.dryRun || !config.telegramToken || !chatId) {
    console.log(`\n----- [DRY RUN] Telegram mesajı → ${chatId}${replyTo ? ` (cevap: ${replyTo})` : ''} -----\n` + text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') + '\n'
      + (buttons ? buttons.map((row) => row.map((b) => `[ ${b.text} ]`).join(' ')).join('\n') + '\n' : ''));
    return null;
  }
  // Telegram hız sınırı: aynı kanala ~saniyede 1 / dakikada ~20 mesaj. Sınır olmadığı için çok sinyal birden gidebilir:
  // aynı kanala mesajlar arası en az 3 sn bekle, 429 gelirse Telegram'ın söylediği süre kadar bekleyip tekrar dene.
  const wait = (lastSent.get(chatId) || 0) + 3000 - Date.now();
  if (wait > 0) await sleep(wait);
  // Telegram uzun süre beklet derse (flood) taramayı kilitleme: mesaj atlanır, sonraki çalıştırmada tarama devam eder
  if (Date.now() < blockedUntil) throw new Error(`Telegram hız sınırı (${Math.ceil((blockedUntil - Date.now()) / 1000)} sn daha), mesaj atlandı`);
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://api.telegram.org/bot${config.telegramToken}/sendMessage`, {
      signal: AbortSignal.timeout(15000), // takılan bağlantı tüm taramayı durdurmasın
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
        ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
        ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
      }),
    });
    lastSent.set(chatId, Date.now());
    if (res.ok) { try { return (await res.json()).result.message_id; } catch { return null; } }
    const body = await res.text();
    if (res.status === 429) {
      let after = 5;
      try { after = Number(JSON.parse(body).parameters.retry_after) || 5; } catch { /* varsayılan 5 sn */ }
      if (after > 20) { // uzun bekleme: bekleme, atla (21:18 tarama kilitlenmesi)
        blockedUntil = Date.now() + after * 1000;
        throw new Error(`Telegram hız sınırı ${after} sn, mesaj atlandı`);
      }
      console.log(`⏳ Telegram hız sınırı, ${after} sn bekleniyor`);
      await sleep((after + 1) * 1000);
      continue;
    }
    // Açılır detay bölümü reddedilirse sinyal kaybolmasın: düz metin olarak tekrar dene
    if (res.status === 400 && text.includes('<blockquote')) {
      text = text.replace(/<blockquote expandable>|<\/blockquote>/g, '');
      continue;
    }
    throw new Error(`Telegram HTTP ${res.status}: ${body}`);
  }
  throw new Error('Telegram: hız sınırı nedeniyle gönderilemedi');
}
const lastSent = new Map();
let blockedUntil = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
