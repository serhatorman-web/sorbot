import { config, TF_LABEL, TREND_TFS, GROUP_LABEL, SYMBOL_NAMES } from './config.js';
import { IND_GROUP } from './analyze.js';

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
  L.push('📊 <b>Hacim ve Para Akışı</b>');
  L.push(`💵 24s hacim: <b>${money(meta.quoteVolume)}</b> · ${meta.changePct >= 0 ? '📈' : '📉'} 24s: <b>${signed(meta.changePct)}</b>`);

  // Mum hacmi
  const vr = sig.volRatio;
  const up = sig.candleDir >= 0;
  let vTxt;
  if (vr >= 2) { vTxt = up ? '🔥 Hacim patlaması, güçlü alım girişi' : '🔥 Hacim patlaması, güçlü satış'; bias += up ? 2 : -2; }
  else if (vr >= 1.3) { vTxt = up ? '📢 Yüksek hacimli alım girişi' : '📢 Yüksek hacimli satış'; bias += up ? 1 : -1; }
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
    L.push(`📦 Açık pozisyon: <b>${money(ex.oiValue)}</b> (${signed(ex.oiChangePct)}) → ${t}`);
  }

  // Funding
  if (has(ex.funding)) {
    const f = ex.funding * 100;
    let t = '⚪ Dengeli';
    if (f >= 0.05) { t = '🔴 Long\'lar çok kalabalık, aşağı silkeleme gelebilir'; bias--; }
    else if (f > 0.01) t = '🟢 Long\'lar ödüyor, piyasa alım yönlü';
    else if (f <= -0.03) { t = '🟢 Short\'lar çok kalabalık, yukarı sıkışma gelebilir'; bias++; }
    else if (f < 0) t = '🔴 Short\'lar ödüyor, piyasa satış yönlü';
    L.push(`💸 Funding: <b>${f.toFixed(4)}%</b> → ${t}`);
  }

  // Long / Short hesap oranı
  if (has(ex.longShort)) {
    const lp = (ex.longShort / (1 + ex.longShort)) * 100;
    let t = '⚪ Dengeli';
    if (lp >= 65) t = '🟡 Herkes long, ters hareket riski';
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
  const L = ['📈 <b>Trend Durumu</b>'];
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
  if (t === 'WaveTrend dipten kesişim') return '🌊 <b>WaveTrend aşırı satımdan yukarı kesti:</b> dip dönüşü sinyali';
  if (t === 'WaveTrend tepeden kesişim') return '🌊 <b>WaveTrend aşırı alımdan aşağı kesti:</b> tepe dönüşü sinyali';
  if (t.startsWith('QQE MOD')) return up ? '🟩 <b>QQE MOD yeşile döndü:</b> alım baskısı onaylandı' : '🟥 <b>QQE MOD kırmızıya döndü:</b> satış baskısı onaylandı';
  const pm = t.match(/^(Pump|Dump): (.+?) ([+-][\d.]+%), ([\d.]+)x hacim$/);
  if (pm) return pm[1] === 'Pump'
    ? `🚀 <b>Ani yükseliş (pump):</b> ${esc(pm[2])} ${pm[3]}, ortalamanın ${pm[4]} katı hacimle`
    : `💣 <b>Ani düşüş (dump):</b> ${esc(pm[2])} ${pm[3]}, ortalamanın ${pm[4]} katı hacimle`;
  return `⚡ ${esc(t)}`;
}

function triggerSection(sig) {
  const L = ['⚡ <b>Sinyali Ne Tetikledi?</b>'];
  const list = sig.trigger.length ? sig.trigger : (sig.supertrend ? ['Supertrend dönüşü'] : []);
  for (const t of list) L.push(triggerText(t, sig.dir));
  const n = list.length;
  L.push(n >= 3 ? `🧭 Özet: 🔥 <b>${n} sinyal aynı anda geldi, güçlü onay</b>`
    : n === 2 ? '🧭 Özet: ✅ <b>2 sinyal birbirini onaylıyor</b>'
      : '🧭 Özet: ☝️ Tek tetik, diğer bölümlerle birlikte değerlendir');
  return L;
}

const NUMERIC = new Set(['RSI', 'StochRSI', 'CCI', 'CMF', 'EWO', 'Momentum', 'WaveTrend', 'QQE MOD', 'Hacim']);
// İndikatörler: kategori başlıkları altında ikon + değer + sade anlam, sonunda özet
function indicatorSection(sig) {
  const L = [];
  const icon = (v) => (v === 1 ? '🟢' : v === -1 ? '🔴' : '⚪');
  const groups = [['mom', '🔁 Momentum ve Güç'], ['trend', '📐 Trend Göstergeleri'], ['flow', '💰 Para ve Hacim Akışı'], ['bench', '🌍 Piyasa Yönü']];
  const total = sig.votes.length;
  const neutral = total - sig.agree - sig.oppose;
  L.push(`🔬 <b>İndikatörler</b> ·✅ ${sig.agree} lehte · ❌ ${sig.oppose} aleyhte · ➖ ${neutral} nötr`);
  for (const [g, title] of groups) {
    const vs = sig.votes.filter((v) => (IND_GROUP[v.name] || 'bench') === g);
    if (!vs.length) continue;
    const ok = vs.filter((v) => v.vote === sig.dir).length;
    L.push('');
    L.push(`<b>${title}</b> (${ok}/${vs.length} lehte)`);
    for (const v of vs) {
      const num = NUMERIC.has(v.name) && v.text !== '-' ? v.text.split(' ').pop() : '';
      const val = num ? ` <code>${esc(num)}</code>` : '';
      L.push(`${icon(v.vote)} <b>${esc(v.name)}</b>${val} · ${esc((sig.desc && sig.desc[v.name]) || v.text)}`);
    }
  }
  const net = (sig.agree - sig.oppose) / total;
  const side = sig.dir === 1 ? 'LONG' : 'SHORT';
  const sum = net >= 0.6 ? `🚀 <b>İndikatörler ${side} yönünü güçlü şekilde destekliyor</b>`
    : net >= 0.3 ? `💪 <b>İndikatörler ${side} yönünü destekliyor</b>`
      : net > 0 ? `↗️ İndikatörler ${side} yönüne hafif eğilimli`
        : '⚠️ <b>İndikatörler bu yönü desteklemiyor</b>';
  L.push('');
  L.push(`🧭 Özet: ${sum}`);
  return L;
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
  const head = sig.pump ? (sig.pump.dir === 1 ? '🚀 <b>PUMP</b>' : '💣 <b>DUMP</b>') : long ? '🟢 <b>LONG</b>' : '🔴 <b>SHORT</b>';
  lines.push(`${head} · <b>#${esc(sig.symbol)}${trName}</b> · ${TF_LABEL[sig.tf]} · #${GROUP_LABEL[sig.group] || sig.group}`);
  if (sig.pump) {
    const p = sig.pump;
    const win = p.window === '15dk' ? "15dk'da" : '1 saatte';
    lines.push(p.dir === 1
      ? `🚀🚀 <b>PUMP ALARMI</b> · ${win} <b>+${p.change.toFixed(2)}%</b> · ${p.volX.toFixed(1)}x hacim`
      : `💣💣 <b>DUMP ALARMI</b> · ${win} <b>${p.change.toFixed(2)}%</b> · ${p.volX.toFixed(1)}x hacim`);
  }
  if (sig.supertrend) lines.push(`🔔 <b>SUPERTREND ${long ? 'AL' : 'SAT'}</b> · ${TF_LABEL[sig.tf]} mum kapanışı`);
  const grade = sig.pump ? '📣 Alarm (puan filtresi uygulanmaz, sadece bilgi)' : sig.score >= 85 ? '💎 Çok güçlü sinyal' : sig.score >= 75 ? '💪 Güçlü sinyal' : sig.score >= 65 ? '👍 Orta güçte sinyal' : '⚠️ Zayıf sinyal';
  lines.push(`🎯 <b>Güven Skoru: ${sig.score}/100</b> ${stars} → ${grade}`);
  lines.push('');
  if (sig.pump) lines.push(...pumpPlan(sig, f));
  else lines.push(...standardPlan(sig, f, pct, long));
  lines.push('');
  lines.push(...volumeSection(sig, meta, ex));
  lines.push('');
  lines.push(...trendSection(sig));
  lines.push('');
  lines.push(...indicatorSection(sig));
  lines.push('');
  lines.push(...triggerSection(sig));
  lines.push('');
  const time = new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  // tr.tradingview.com → Türkçe arayüz; interval → sinyalin zaman dilimi (15 / 60 / 240 dk)
  const tvInterval = { '15m': '15', '1h': '60', '4h': '240', '1d': 'D' }[sig.tf] || '60';
  lines.push(`🕒 ${time} · 📈 <a href="https://tr.tradingview.com/chart/?symbol=${encodeURIComponent(tvSym)}&amp;interval=${tvInterval}">Grafiği ${TF_LABEL[sig.tf]} TradingView'da aç</a>`);
  lines.push('<i>Yatırım tavsiyesi değildir. Kaldıraçlı işlemde risk yönetimi sizin sorumluluğunuzdadır.</i>');
  return lines.join('\n');
}

const NUMS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
const levTxt = (stopPct) => Math.max(1, Math.min(config.maxLeverage, Math.floor(config.maxMarginLossPct / stopPct)));

// Pump/Dump için iki senaryolu plan: A = hareketin yönünde geri çekilmeden giriş, B = ters tepki işlemi
function pumpPlan(sig, f) {
  const p = sig.pump;
  const d = p.dir;
  const R = p.hi - p.lo;
  const ext = d === 1 ? p.hi : p.lo; // hareketin uç noktası (zirve / dip)
  const at = (x) => ext - d * x * R; // x: geri çekilme oranı (0 = uç, 1 = başlangıç, negatif = uçun ötesi)
  const price = sig.entry;
  const L = [];
  L.push(`🧾 <b>İşlem Planı (${d === 1 ? 'Pump' : 'Dump'})</b>`);
  L.push(`📏 Hareket aralığı: <code>${f(d === 1 ? p.lo : p.hi)}</code> → <code>${f(ext)}</code> (${d === 1 ? '+' : '-'}${((R / (d === 1 ? p.lo : p.hi)) * 100).toFixed(2)}%)`);
  L.push(`💰 Şu anki fiyat: <code>${f(price)}</code>`);

  const block = (title, tdir, zone, stop, tps, tpNotes, cond) => {
    const mid = (zone[0] + zone[1]) / 2;
    const risk = Math.abs(mid - stop);
    const sp = (risk / mid) * 100;
    const pc = (x) => (((x - mid) / mid) * 100 * tdir).toFixed(2);
    const rr = Math.abs(tps[tps.length - 1] - mid) / risk;
    const out = ['', title, cond];
    out.push(`💰 Giriş bölgesi: <code>${f(Math.min(...zone))} – ${f(Math.max(...zone))}</code> (kademeli)`);
    out.push(`🛑 Stop: <code>${f(stop)}</code> <b>(-${sp.toFixed(2)}%)</b>`);
    tps.forEach((tp, i) => out.push(`${NUMS[i]} TP${i + 1}: <code>${f(tp)}</code> <b>(+${pc(tp)}%)</b>${tpNotes[i] ? ` · ${tpNotes[i]}` : ''}`));
    out.push(`⚖️ Risk/Ödül: <b>1:${rr.toFixed(1)}</b> · 🔧 Maks. kaldıraç: <b>${levTxt(sp)}x</b>`);
    return out;
  };

  // Hangi plan öncelikli? Üst trend hareketin tersine değilse ve RSI aşırı uçta değilse devam (A), aksi halde tepki (B)
  const upAgainst = sig.uppers.some((u) => u.trend === -d);
  const exhausted = d === 1 ? sig.rsi >= 80 : sig.rsi <= 20;
  const preferA = !upAgainst && !exhausted;
  const why = preferA ? 'üst trend destekliyor, RSI aşırı uçta değil' : exhausted ? `RSI ${sig.rsi.toFixed(0)} ile aşırı ${d === 1 ? 'alımda' : 'satımda'}` : 'üst trend harekete ters';

  const aZone = [at(0.382), at(0.5)];
  const A = block(
    `🅰️ <b>Plan A · Devam (${d === 1 ? 'LONG' : 'SHORT'})</b>${preferA ? ' ⭐ öncelikli' : ''}`, d, aZone, at(0.786),
    [at(0), at(-0.272), at(-0.618)],
    [d === 1 ? 'zirve testi' : 'dip testi', 'yeni ' + (d === 1 ? 'zirve' : 'dip'), 'uzama hedefi'],
    `⏳ Kovalama, ${d === 1 ? 'geri çekilmeyi' : 'tepki yükselişini'} bekle (hareketin %38–50'si)`,
  );
  const inZone = d === 1 ? price <= Math.max(...aZone) : price >= Math.min(...aZone);
  A.splice(3, 0, inZone ? '✅ Fiyat şu an giriş bölgesinde' : `⌛ Fiyat henüz bölgeye gelmedi, limit emirle bekle`);

  const B = block(
    `🅱️ <b>Plan B · Tepki (${d === 1 ? 'SHORT' : 'LONG'})</b>${!preferA ? ' ⭐ öncelikli' : ''}`, -d, [at(0), at(0.1)], at(-0.236),
    [at(0.382), at(0.618)], d === 1 ? ['ilk geri çekilme hedefi', 'derin geri çekilme'] : ['ilk tepki hedefi', 'güçlü tepki'],
    `☝️ Sadece 15dk mum ${d === 1 ? 'zirvenin altında zayıf' : 'dibin üstünde güçlü'} kapanırsa ve hacim düşerse`,
  );
  L.push(...(preferA ? [...A, ...B] : [...B, ...A]));
  L.push('');
  L.push(`🧭 Özet: ${preferA ? '🅰️ Devam planı öncelikli' : '🅱️ Tepki planı öncelikli'} (${why})`);
  L.push('⚠️ <i>Ani hareketlerde fitil ve sert geri çekilme sık olur; tam giriş yerine kademeli gir, stopu mutlaka koy.</i>');
  return L;
}

function standardPlan(sig, f, pct, long) {
  const lines = [];
  lines.push('🧾 <b>İşlem Planı</b>');
  lines.push(`💰 Giriş: <code>${f(sig.entry)}</code> · şu anki fiyat`);
  const tpNote = ['ilk kâr al, stopu girişe çek', 'kârın bir kısmını daha al', 'ana hedef'];
  const nums = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
  sig.tps.forEach((tp, i) => lines.push(`${nums[i] || '✅'} TP${i + 1}: <code>${f(tp)}</code> <b>(+${pct(tp)}%)</b>${tpNote[i] && sig.tps.length === 3 ? ` · ${tpNote[i]}` : ''}`));
  lines.push(`🛑 Stop: <code>${f(sig.sl)}</code> <b>(-${sig.stopPct.toFixed(2)}%)</b> · son 10 mumun ${long ? 'dibinin altı' : 'tepesinin üstü'}`);
  const rr = sig.tps.length ? Math.abs(sig.tps[sig.tps.length - 1] - sig.entry) / Math.abs(sig.entry - sig.sl) : 0;
  lines.push(`⚖️ Risk/Ödül: <b>1:${rr.toFixed(1)}</b> → 1 birim riske ${rr.toFixed(1)} birim kazanç hedefi`);
  const lossAtStop = sig.stopPct * sig.leverage;
  lines.push(`🔧 Önerilen maks. kaldıraç: <b>${sig.leverage}x</b> → stop olursa teminatın yaklaşık %${lossAtStop.toFixed(0)} kadarı gider`);
  return lines;
}

// Kanal erişim kontrolü (mesaj atmadan): kanal adını döner, erişim yoksa null
export async function chatTitle(chatId) {
  if (!config.telegramToken) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${config.telegramToken}/getChat?chat_id=${encodeURIComponent(chatId)}`);
    const j = await res.json();
    return j.ok ? `✅ ${esc(j.result.title)}` : null;
  } catch { return null; }
}

// Sinyalin gideceği kanal: BTC/ETH → BTC-ETH kanalı, diğerleri grubunun kanalı
export function channelFor(sig) {
  const key = ['BTCUSDT', 'ETHUSDT'].includes(sig.symbol) ? 'BTCETH' : sig.group;
  return config.channels[key] || config.telegramChatId;
}

export async function send(text, chatId = config.telegramChatId) {
  if (config.dryRun || !config.telegramToken || !chatId) {
    console.log(`\n----- [DRY RUN] Telegram mesajı → ${chatId} -----\n` + text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') + '\n');
    return;
  }
  const res = await fetch(`https://api.telegram.org/bot${config.telegramToken}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram HTTP ${res.status}: ${await res.text()}`);
}
