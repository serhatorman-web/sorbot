// Hızlı tarama (her dakika): 5dk mumlarda hareket BAŞLARKEN pump/dump giriş sinyali.
// Kullanım: node src/fast.js [--dry]
import { config, TREND_TFS, GROUP_BENCHMARK, INVERSE_SYMBOLS } from './config.js';
import * as B from './binance.js';
import { compute, evaluate, finalize, confirmCount, wtDot, votes, describe, confluenceAt, momentumStatus, coreEvents } from './analyze.js';
import { ignitionAt, atr5 } from './ignition.js';
import { formatSignal, send, channelFor, signalButtons } from './telegram.js';
import { loadSymbols, loadState, saveState, recordSignal } from './symbols.js';

async function loadAll(symbol) {
  const inds = {};
  for (const tf of TREND_TFS) inds[tf] = compute(await B.klines(symbol, tf));
  return inds;
}

async function main() {
  if (!config.pumpAlerts) return;
  const started = Date.now();
  const state = loadState();
  state.sent ||= {};
  const groupOf = loadSymbols();
  const hits = [];

  await B.pool([...groupOf.keys()], config.concurrency, async (sym) => {
    try {
      const group = groupOf.get(sym);
      const k = await B.klines(sym, '5m', 150, true); // açık mum dahil
      const atr = atr5(k);
      const n = k.c.length;
      let ind5 = null;
      // Önce açık mum (en erken), yoksa az önce kapanan mum
      for (const i of [n - 1, n - 2]) {
        const ign = ignitionAt(k, i, group, atr);
        if (!ign) continue;
        // 5dk çoklu onay (RSI, StochRSI, MACD, DynaRange, QQE MOD, WaveTrend)
        ind5 ||= compute(k);
        ign.confirm = confirmCount(ind5, i, ign.dir);
        if (ign.confirm.length < (config.ignition[group] || config.ignition.KRIPTO).confirm) continue;
        // 5dk WaveTrend son yuvarlağı pump'ta yeşil, dump'ta kırmızı olmalı
        ign.wtDot = wtDot(ind5, i);
        if (config.wtFilter && ign.wtDot.dir !== ign.dir) continue;
        const kind = ign.dir === 1 ? 'pump' : 'dump';
        const last = state.sent[`${sym}|${kind}`];
        if (last && Date.now() - last < config.pumpCooldownMin * 60e3) break;
        hits.push({ sym, group, ign, kind, ind5, i });
        break;
      }
    } catch { /* sembol yok / geçici hata: atla */ }
  });

  const benchCache = {};
  const used = {};
  let sent = 0;
  let tick = null;
  hits.sort((a, b) => b.ign.volX - a.ign.volX);
  for (const h of hits) {
    try {
      const b = GROUP_BENCHMARK[h.group];
      if (b && !benchCache[b.symbol]) benchCache[b.symbol] = await loadAll(b.symbol);
      const inds = await loadAll(h.sym);
      const g = h.ign;
      const label = `${g.dir === 1 ? 'Pump' : 'Dump'} başlangıcı: ${g.mv >= 0 ? '+' : ''}${g.mv.toFixed(2)}%, ${g.volX.toFixed(1)}x hacim`;
      const s = evaluate(h.sym, '15m', inds, b ? benchCache[b.symbol] : null, {
        group: h.group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(h.sym), isBench: !!b && b.symbol === h.sym,
        forced: { dir: g.dir, kind: h.kind, names: [label], ign: g },
      });
      if (!s) continue;
      // Seviyeler erken tespit planından
      // Hacim bölümü de 5dk ateşleme verisini göstersin (15dk mumu değil)
      Object.assign(s, { volRatio: g.volX, takerBuy: g.taker, candleDir: g.dir, wtDot: g.wtDot, wtTf: '5dk' });
      // İndikatör tablosu ve çekirdek onay 5dk grafikten (sinyalin ve grafik linkinin zaman dilimi)
      const benchVote = s.votes.find((x) => x.name === (b ? b.name : null));
      s.votes = votes(h.ind5, h.i, benchVote ? benchVote.vote : 0, b ? b.name : null);
      s.desc = describe(h.ind5, h.i, benchVote ? benchVote.vote : 0, b ? b.name : null);
      s.agree = s.votes.filter((x) => x.vote === g.dir).length;
      s.oppose = s.votes.filter((x) => x.vote === -g.dir).length;
      const c5 = confluenceAt(h.ind5, h.i, g.dir, 0);
      Object.assign(s, { fullConf: !!c5?.core, confLate: c5?.late || null, confTf: '5dk', mstat: momentumStatus(h.ind5, h.i, g.dir), events: coreEvents(h.ind5, h.i, g.dir), sigBar: null });
      Object.assign(s, { entry: g.entry, sl: g.sl, tps: g.tps, stopPct: g.stopPct,
        leverage: Math.max(1, Math.min(config.maxLeverage, Math.floor(config.maxMarginLossPct / g.stopPct))) });
      finalize(s, await B.futuresExtras(h.sym, '5m'));
      const ch = channelFor(s);
      if (config.maxSignalsPerRun && (used[ch] = (used[ch] || 0) + 1) > config.maxSignalsPerRun) continue;
      tick ||= await B.tickers24h().catch(() => new Map());
      const t = tick.get(h.sym);
      const mid = await send(formatSignal(s, { tickSize: 0, quoteVolume: t?.quoteVolume ?? NaN, changePct: t?.changePct ?? 0 }), ch, null, signalButtons(s));
      recordSignal(s, ch, mid);
      state.sent[`${h.sym}|${h.kind}`] = Date.now();
      sent++;
      console.log(`  [${h.group}] ${h.sym} ${h.kind.toUpperCase()} ${label} skor=${s.score}`);
    } catch (e) {
      console.log(`${h.sym}: ${e.message}`);
    }
  }
  console.log(`Hızlı tarama: ${groupOf.size} sembol · erken pump/dump: ${hits.length} · gönderilen: ${sent} · ${((Date.now() - started) / 1000).toFixed(1)} sn`);
  if (sent && !config.dryRun) saveState(state);
}

main().catch((e) => { console.error(e); process.exit(1); });
