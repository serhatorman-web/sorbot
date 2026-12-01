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
  lines.push(`${long ? '🟢 <b>LONG</b>' : '🔴 <b>SHORT</b>'} · <b>#${esc(sig.symbol)}${trName}</b> · ${TF_LABEL[sig.tf]} · #${GROUP_LABEL[sig.group] || sig.group}`);
  if (sig.supertrend) lines.push(`🔔 <b>SUPERTREND ${long ? 'AL' : 'SAT'}</b> · ${TF_LABEL[sig.tf]} mum kapanışı`);
  lines.push(`🎯 <b>Güven Skoru: ${sig.score}/100</b> ${stars}`);
  lines.push('');
  lines.push(`💰 <b>Giriş:</b> <code>${f(sig.entry)}</code>`);
  sig.tps.forEach((tp, i) => lines.push(`✅ <b>TP${i + 1}:</b> <code>${f(tp)}</code> (+${pct(tp)}%)`));
  lines.push(`🛑 <b>Stop:</b> <code>${f(sig.sl)}</code> (-${sig.stopPct.toFixed(2)}%)`);
  lines.push(`⚖️ R:R 1:${sig.tps.length ? (Math.abs(sig.tps[sig.tps.length - 1] - sig.entry) / Math.abs(sig.entry - sig.sl)).toFixed(1) : '-'} · Önerilen maks. kaldıraç: <b>${sig.leverage}x</b>`);
  lines.push('');

  lines.push(...volumeSection(sig, meta, ex));
  lines.push('');

  lines.push(...trendSection(sig));
  lines.push('');
  lines.push(...indicatorSection(sig));
  lines.push('');

  lines.push(`⚡ Tetik: ${esc(sig.trigger.join(', '))}`);
  const time = new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  lines.push(`🕒 ${time} · <a href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSym)}">Grafik</a>`);
  lines.push('<i>Yatırım tavsiyesi değildir. Kaldıraçlı işlemde risk yönetimi sizin sorumluluğunuzdadır.</i>');
  return lines.join('\n');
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
