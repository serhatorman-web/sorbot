import { config, TF_LABEL, TREND_TFS, GROUP_LABEL, SYMBOL_NAMES } from './config.js';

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

  lines.push('📊 <b>Hacim</b>');
  lines.push(`24s hacim: ${money(meta.quoteVolume)} · 24s değişim: ${meta.changePct >= 0 ? '+' : ''}${meta.changePct.toFixed(2)}%`);
  lines.push(`Mum hacmi: ${sig.volRatio.toFixed(2)}x ort. · Taker alım: %${(sig.takerBuy * 100).toFixed(0)}`);
  const fx = [];
  if (ex.funding !== null && ex.funding !== undefined) fx.push(`Funding: ${(ex.funding * 100).toFixed(4)}%`);
  if (ex.oiChangePct !== null && ex.oiChangePct !== undefined) fx.push(`OI: ${money(ex.oiValue)} (${ex.oiChangePct >= 0 ? '+' : ''}${ex.oiChangePct.toFixed(2)}%)`);
  if (ex.longShort !== null && ex.longShort !== undefined) fx.push(`L/S: ${ex.longShort.toFixed(2)}`);
  if (fx.length) lines.push(fx.join(' · '));
  lines.push('');

  lines.push('📈 <b>Trend Tablosu</b>');
  lines.push('<pre>' + TREND_TFS.map((t) => `${pad(TF_LABEL[t], 5)} ${trendTxt(sig.trends[t])}`).join('\n') + '</pre>');
  const inTrend = sig.entryTrend === sig.dir;
  lines.push(`${inTrend ? '✅' : '⚠️'} İşlem ${TF_LABEL[sig.tf]} trend yönünde${inTrend ? '' : ' <b>değil</b>'}`);
  const upAll = sig.uppers.every((u) => u.trend === sig.dir);
  const upTxt = sig.uppers.map((u) => `${TF_LABEL[u.tf]} ${u.trend === 1 ? '↑' : u.trend === -1 ? '↓' : '→'}`).join(' · ');
  lines.push(`${upAll ? '✅' : '⚠️'} Üst trend: ${upTxt} ${upAll ? '(uyumlu)' : '(kısmen uyumlu)'}`);
  lines.push('');

  lines.push(`🧭 <b>İndikatörler</b> (${sig.agree} lehte / ${sig.oppose} aleyhte / ${sig.votes.length - sig.agree - sig.oppose} nötr)`);
  lines.push('<pre>' + sig.votes.map((v) => `${pad(v.name, 10)} ${esc(pad(v.text, 11))} ${voteTxt(v.vote)}`).join('\n') + '</pre>');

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
