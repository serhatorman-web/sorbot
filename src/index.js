import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, TF_MS, TREND_TFS, GROUP_BENCHMARK, INVERSE_SYMBOLS, GROUP_LABEL } from './config.js';
import * as B from './binance.js';
import { compute, evaluate, finalize, detectPump } from './analyze.js';
import { formatSignal, send, channelFor, chatTitle } from './telegram.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const statePath = path.join(root, 'state', 'sent.json');

function loadSymbols() {
  const txt = fs.readFileSync(path.join(root, 'symbols.txt'), 'utf8');
  const out = new Map(); // sembol → grup
  let group = 'KRIPTO';
  for (let line of txt.split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim();
    if (!line) continue;
    const g = line.match(/^\[(.+)\]$/);
    if (g) { group = g[1].toUpperCase(); continue; }
    if (!config.symbolGroups.includes(group)) continue;
    for (const s of line.split(/[\s,]+/)) {
      const sym = s.toUpperCase().replace(/^BINANCE:/, '').replace(/\.P$/, '');
      if (sym && !out.has(sym)) out.set(sym, group);
    }
  }
  return out;
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return { sent: {}, alerts: {} }; }
}
function saveState(st) {
  const cutoff = Date.now() - 3 * 86400e3;
  for (const [k, t] of Object.entries(st.sent)) if (t < cutoff) delete st.sent[k];
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(st, null, 2) + '\n');
}

async function loadAll(symbol) {
  const inds = {};
  for (const tf of TREND_TFS) inds[tf] = compute(await B.klines(symbol, tf));
  return inds;
}

async function main() {
  const started = Date.now();
  const state = loadState();
  state.sent ||= {};
  state.alerts ||= {};

  let info;
  let tick;
  try {
    [info, tick] = await Promise.all([B.exchangeInfo(), B.tickers24h()]);
  } catch (e) {
    if (e instanceof B.GeoBlockedError) {
      const day = new Date().toISOString().slice(0, 10);
      console.error('❌ ' + e.message);
      if (state.alerts.geo !== day) {
        await send('⚠️ <b>SORBOT</b>: Binance vadeli API bu sunucudan erişimi engelliyor (HTTP 451). README → "Binance erişim sorunu" bölümüne bakın.');
        state.alerts.geo = day;
        saveState(state);
      }
      process.exit(1);
    }
    console.error('❌ Binance verisi alınamadı: ' + e.message);
    await send(`⚠️ <b>SORBOT</b>: Binance verisi alınamadı.\n<code>${String(e.message).slice(0, 300).replace(/[<>&]/g, '')}</code>`);
    process.exit(1);
  }

  const groupOf = loadSymbols();
  const wanted = [...groupOf.keys()];
  const missing = wanted.filter((s) => !info.has(s));
  const minVol = (s) => (groupOf.get(s) === 'KRIPTO' ? config.minQuoteVolume24h : config.minQuoteVolume24hTradfi);
  const symbols = wanted.filter((s) => info.has(s) && (tick.get(s)?.quoteVolume ?? 0) >= minVol(s));
  if (missing.length) console.log(`Binance vadelide bulunamayan/işlem görmeyen: ${missing.join(', ')}`);
  const perGroup = {};
  for (const s of symbols) perGroup[groupOf.get(s)] = (perGroup[groupOf.get(s)] || 0) + 1;
  console.log(`Taranacak sembol: ${symbols.length} / ${wanted.length} ${JSON.stringify(perGroup)}`);

  // Grup kıyas endekslerini (BTC, QQQ) bir kez yükle
  const benchData = {};
  for (const g of new Set(symbols.map((s) => groupOf.get(s)))) {
    const b = GROUP_BENCHMARK[g];
    if (b && !benchData[b.symbol]) benchData[b.symbol] = await loadAll(b.symbol);
  }

  const candidates = [];
  const pumps = [];
  await B.pool(symbols, config.concurrency, async (sym) => {
    try {
      const group = groupOf.get(sym);
      const b = GROUP_BENCHMARK[group];
      const bench = b ? benchData[b.symbol] : null;
      const inds = benchData[sym] || (await loadAll(sym));
      const opts = { group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(sym), isBench: !!b && b.symbol === sym };
      for (const tf of config.entryTimeframes) {
        const s = evaluate(sym, tf, inds, bench, opts);
        if (s) candidates.push(s);
      }
      if (config.pumpAlerts) {
        const p = detectPump(inds['15m'], group);
        if (p) { const s = evaluate(sym, '15m', inds, bench, { ...opts, forced: p }); if (s) pumps.push(s); }
      }
    } catch (e) {
      console.log(`${sym}: ${e.message}`);
    }
  });

  // Tekrar/cooldown filtresi + ön eleme (vadeli verileri en fazla 10 puan ekler)
  const fresh = candidates.filter((s) => {
    const key = `${s.symbol}|${s.tf}|${s.dir}`;
    const last = state.sent[key];
    return !(last && s.triggerBarTime - last < config.cooldownBars * TF_MS[s.tf]);
  });
  const minOf = (s) => (s.supertrend ? Math.min(config.stMinScore, config.minScore) : config.minScore);
  fresh.forEach((s) => finalize(s, null));
  const pre = fresh.filter((s) => s.score + 6 >= minOf(s));

  const finals = [];
  await B.pool(pre, 6, async (s) => {
    const ex = await B.futuresExtras(s.symbol, s.tf);
    finalize(s, ex);
    if (s.score >= minOf(s)) finals.push(s);
  });
  // Supertrend dönüşleri önce, sonra puana göre
  finals.sort((a, b) => b.supertrend - a.supertrend || b.score - a.score);
  // Kota grup başına: kripto sinyalleri Nasdaq/Emtia sinyallerini bastırmasın
  const used = {};
  const toSend = finals.filter((s) => { const c = channelFor(s); return (used[c] = (used[c] || 0) + 1) <= config.maxSignalsPerRun; });

  // Pump / Dump alarmları: puan/trend filtresi yok, sadece tekrar engeli ve kanal başına kota
  const freshPumps = pumps.filter((s) => {
    const last = state.sent[`${s.symbol}|${s.kind}`];
    return !(last && s.triggerBarTime - last < config.pumpCooldownMin * 60e3);
  });
  await B.pool(freshPumps, 6, async (s) => finalize(s, await B.futuresExtras(s.symbol, '15m')));
  freshPumps.sort((a, b) => Math.abs(b.pump.change) - Math.abs(a.pump.change));
  const usedP = {};
  const pumpsToSend = freshPumps.filter((s) => { const c = channelFor(s); return (usedP[c] = (usedP[c] || 0) + 1) <= config.maxSignalsPerRun; });
  toSend.push(...pumpsToSend);

  let sendErrors = 0;
  for (const s of toSend) {
    const t = tick.get(s.symbol);
    const msg = formatSignal(s, { tickSize: info.get(s.symbol).tickSize, quoteVolume: t.quoteVolume, changePct: t.changePct });
    try {
      await send(msg, channelFor(s));
      state.sent[s.kind === 'signal' ? `${s.symbol}|${s.tf}|${s.dir}` : `${s.symbol}|${s.kind}`] = s.triggerBarTime;
    } catch (e) {
      sendErrors++;
      console.error(`❌ Telegram'a gönderilemedi ${s.symbol}: ${e.message}`);
    }
  }

  // Elle başlatılan çalıştırmada (Run workflow) Telegram'a durum özeti gönder
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const chans = [];
    for (const [k, id] of Object.entries(config.channels)) chans.push(`${k}: ${(await chatTitle(id)) ?? '❌ erişilemedi'}`);
    const best = [...fresh].sort((a, b) => b.score - a.score).slice(0, 3)
      .map((s) => `${s.symbol} ${s.tf} ${s.dir === 1 ? 'LONG' : 'SHORT'} (${s.score})`).join(', ');
    await send(
      `🤖 <b>SORBOT tarama özeti</b>\n` +
      `Taranan sembol: ${symbols.length} / ${wanted.length} (${Object.entries(perGroup).map(([g, n]) => `${GROUP_LABEL[g] || g} ${n}`).join(' · ')})\n` +
      `Tetikli aday: ${candidates.length} · Puan≥${config.minScore}: ${finals.length} · Pump/Dump: ${pumpsToSend.length} · Gönderilen: ${toSend.length - sendErrors}\n` +
      (best ? `En yüksek adaylar: ${best}\n` : '') +
      `Binance bağlantısı ✅ · Telegram bağlantısı ✅\n` +
      `Kanallar: ${chans.join(' · ')}`,
    );
  }
  if (sendErrors) process.exitCode = 1;

  console.log(`Aday: ${candidates.length} · Taze: ${fresh.length} · Puan≥${config.minScore}: ${finals.length} · Gönderilen: ${toSend.length} · ${((Date.now() - started) / 1000).toFixed(1)} sn`);
  for (const s of pumpsToSend) console.log(`  [${s.group}] ${s.symbol} ${s.kind.toUpperCase()} ${s.trigger[0]} skor=${s.score}`);
  for (const s of finals) console.log(`  [${s.group}] ${s.symbol} ${s.tf} ${s.dir === 1 ? 'LONG' : 'SHORT'}${s.supertrend ? ' [ST]' : ''} skor=${s.score} ${JSON.stringify(s.parts)} ceza=${s.penalty}`);
  if (!config.dryRun) saveState(state);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
