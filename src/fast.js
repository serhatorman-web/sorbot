// Hızlı tarama (her dakika): 5dk mumlarda hareket BAŞLARKEN pump/dump giriş sinyali.
// Kullanım: node src/fast.js [--dry]
import { config, TREND_TFS, GROUP_BENCHMARK, INVERSE_SYMBOLS } from './config.js';
import * as B from './binance.js';
import { compute, evaluate, finalize, confirmCount, votes, describe, confluenceAt, momentumStatus, coreEvents, scoreOk, voteScore } from './analyze.js';
import { masaBilgi, avciBilgi } from './avci-canli.js';
import { ignitionAt, atr5, burst1mAt } from './ignition.js';
import { formatSignal, send, channelFor, signalButtons } from './telegram.js';
import { loadSymbols, loadState, saveState, recordSignal, loadJson, saveJson } from './symbols.js';
import { ensureChannels } from './channels.js';
import { sendSignal, flushPending } from './pending.js';
import { srPlan } from './levels.js';
import { sonDakikaGonder } from './bulten.js';
import { veriGonder } from './takvim.js';

async function loadAll(symbol) {
  const inds = {};
  for (const tf of TREND_TFS) inds[tf] = compute(await B.klines(symbol, tf));
  return inds;
}

async function main() {
  // Nabız: döngü her dakika yaşadığını yazar → komutan 9 dk nabız görmezse işi yeniden başlatır (src/nabiz.js)
  if (!config.dryRun) { try { saveJson('health.json', { ...loadJson('health.json', {}), lastLoop: new Date(Math.floor(Date.now() / 60e3) * 60e3).toISOString() }); } catch {} }
  // Önce önceki taramalarda Telegram hız sınırına takılıp sıraya giren sinyaller (her dakika denenir)
  try { await flushPending(); } catch (e) { console.log(`sıra hatası: ${e.message}`); }
  // 🚨 Son dakika · önemli haber her dakika (kullanıcı 05.12 gece: "acil önemli haberler anında gelsin" → SORBOT Haber kanalı).
  // 15dk kapanış dakikasında normal tarama (index.js) zaten bakıyor.
  if (new Date().getUTCMinutes() % 15 !== 0) {
    try { await ensureChannels(); const st = loadState(); if (await sonDakikaGonder(st, B.tickers24h) && !config.dryRun) saveState(st); } catch (e) { console.log(`son dakika: ${e.message}`); }
    // 🔔 Ekonomik takvim: saati gelen veri açıklandıysa canlı sonuç (kullanıcı 06.12)
    try { const st = loadState(); if (await veriGonder(st) && !config.dryRun) saveState(st); } catch (e) { console.log(`ekonomik veri: ${e.message}`); }
  }
  // Mum içi erken uyarı: 15dk/1sa/4sa sinyal onayı mum kapanmadan oluştuğu dakika gönderilir.
  // 15dk kapanış dakikasında normal tarama zaten çalıştığı için o dakika atlanır (Binance istek sınırı).
  if (config.liveSignals && new Date().getUTCMinutes() % 15 !== 0) {
    try {
      process.env.SORBOT_LIVE = '1';
      const live = await import('./index.js');
      await live.main();
    } catch (e) { console.log(`canlı tarama hatası: ${e.message}`); }
  }
  if (!config.pumpAlerts) return;
  await ensureChannels();
  const started = Date.now();
  const state = loadState();
  state.sent ||= {};
  const groupOf = loadSymbols();
  const hits = [];
  const five = []; // 5dk kapanışında sinyal onay kontrolü yapılacak semboller

  await B.pool([...groupOf.keys()], config.concurrency, async (sym) => {
    try {
      const group = groupOf.get(sym);
      const k = await B.klines(sym, '5m', 300, true); // açık mum dahil (5dk sinyal onayı için en az 210 mum gerekir)
      const atr = atr5(k);
      const n = k.c.length;
      let ind5 = null;

      // 0) 5dk sinyal onay (RSI + StochRSI + MACD): 5dk mum kapanır kapanmaz
      //    (ör. DUSK 15:50, PEPE 16:05 — pump/dump hareketi başlamadan önce)
      if (config.fiveMinSignals && n >= 3 && Date.now() - k.t[n - 1] < 55e3) { // açık mum yeni başladı = 5dk mum az önce kapandı
        const kc = { ...k };
        for (const f of ['t', 'o', 'h', 'l', 'c', 'v', 'qv', 'tbv']) kc[f] = k[f].slice(0, n - 1); // sadece kapanmış mumlar
        kc.livePrice = k.c[n - 1];
        five.push({ sym, group, ind5c: compute(kc) });
      }

      // 1) Kripto: 1dk hacim patlaması (hareketin ilk dakikası) — 5dk kuralından önce bakılır
      if (group === 'KRIPTO' && config.burst1m.enabled) {
        const k1 = await B.klines(sym, '1m', 130); // sadece kapanmış 1dk mumlar
        const b = burst1mAt(k1, k1.c.length - 1, atr5(k1));
        if (b) {
          const kind = b.dir === 1 ? 'pump' : 'dump';
          const last = state.sent[`${sym}|${kind}`];
          if (!(last && Date.now() - last < config.pumpCooldownMin * 60e3)) {
            ind5 = compute(k);
            b.confirm = confirmCount(ind5, n - 1, b.dir);
            hits.push({ sym, group, ign: b, kind, ind5, i: n - 1 });
            return;
          }
        }
      }
      // Önce açık mum (en erken), yoksa az önce kapanan mum
      for (const i of [n - 1, n - 2]) {
        const ign = ignitionAt(k, i, group, atr);
        if (!ign) continue;
        // 5dk çoklu onay (RSI, StochRSI, MACD, DynaRange, QQE MOD)
        ind5 ||= compute(k);
        ign.confirm = confirmCount(ind5, i, ign.dir);
        if (ign.confirm.length < (config.ignition[group] || config.ignition.KRIPTO).confirm) continue;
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
      const label = `${g.dir === 1 ? 'Pump' : 'Dump'} başlangıcı${g.burst ? ' (1dk)' : ''}: ${g.mv >= 0 ? '+' : ''}${g.mv.toFixed(2)}%, ${g.volX.toFixed(1)}x hacim`;
      const s = evaluate(h.sym, '15m', inds, b ? benchCache[b.symbol] : null, {
        group: h.group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(h.sym), isBench: !!b && b.symbol === h.sym,
        forced: { dir: g.dir, kind: h.kind, names: [label], ign: g },
      });
      if (!s) continue;
      // Seviyeler erken tespit planından
      // Hacim bölümü de 5dk ateşleme verisini göstersin (15dk mumu değil)
      Object.assign(s, { volRatio: g.volX, takerBuy: g.taker, candleDir: g.dir });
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
      // Pump/dump da gerçek destek/dirençle (kullanıcı 02.12): 5dk + 15dk + 1sa seviyeleri
      const sp = srPlan({ ...inds, '5m': h.ind5 }, '5m', Date.now(), g.dir, g.entry, h.ind5.atr[h.i]);
      if (sp.sl != null) {
        const stopPct = (Math.abs(g.entry - sp.sl) / g.entry) * 100;
        Object.assign(s, { sl: sp.sl, tps: sp.tps, stopPct, leverage: Math.max(1, Math.min(config.maxLeverage, Math.floor(config.maxMarginLossPct / stopPct))),
          lv: { slLabel: sp.slLabel, tpLabels: sp.tpLabels, pull: sp.pull, warn: sp.warn } });
      }
      finalize(s, await B.futuresExtras(h.sym, '5m'));
      if (!scoreOk(s)) continue; // düşük işlem skoru (BTC/ETH hariç) · baraj eskisi gibi 15dk göstergelerle
      s.trade = voteScore(s.votes, g.dir); // mesajdaki skor, mesajdaki 5dk indikatörlerle aynı (Teknik ajan satırı)
      // Ajanlar masası + likidasyon haritası + haber/son dakika (kullanıcı 05.12: pump/dump'ta da olsun). Sinyal gecikmesin: en fazla 25 sn
      try {
        const btc = h.sym === 'BTCUSDT' ? inds : benchCache.BTCUSDT || (benchCache.BTCUSDT = await loadAll('BTCUSDT'));
        await Promise.race([(async () => { await masaBilgi([s], new Map([[h.sym, inds]]), btc); if (s.avci) await avciBilgi([s], B.get); })(), new Promise((r) => setTimeout(r, 25e3))]);
      } catch (e) { console.log(`pump masa bilgi ${h.sym}: ${e.message}`); }
      const ch = channelFor(s);
      if (config.maxSignalsPerRun && (used[ch] = (used[ch] || 0) + 1) > config.maxSignalsPerRun) continue;
      tick ||= await B.tickers24h().catch(() => new Map());
      const t = tick.get(h.sym);
      if (!(await sendSignal(s, ch, formatSignal(s, { tickSize: 0, quoteVolume: t?.quoteVolume ?? NaN, changePct: t?.changePct ?? 0 }), signalButtons(s), state, `${h.sym}|${h.kind}`, Date.now()))) continue;
      sent++;
      console.log(`  [${h.group}] ${h.sym} ${h.kind.toUpperCase()} ${label} skor=${s.score}`);
    } catch (e) {
      console.log(`${h.sym}: ${e.message}`);
    }
  }
  // ---- 5dk sinyal onay sinyalleri (5dk mum kapanışında) ----
  let sent5 = 0;
  for (const f of five) {
    try {
      const li = f.ind5c.k.c.length - 1;
      const dirs = [1, -1].filter((d) => confluenceAt(f.ind5c, li, d)?.core);
      if (!dirs.length) continue;
      const b = GROUP_BENCHMARK[f.group];
      if (b && !benchCache[b.symbol]) benchCache[b.symbol] = await loadAll(b.symbol);
      const inds = { ...(await loadAll(f.sym)), '5m': f.ind5c };
      const bench = b ? { ...benchCache[b.symbol] } : null;
      if (bench && !bench['5m']) bench['5m'] = compute(await B.klines(b.symbol, '5m', 300));
      const s = evaluate(f.sym, '5m', inds, bench, { group: f.group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(f.sym), isBench: !!b && b.symbol === f.sym });
      if (!s || !s.fullConf) continue;
      const key = `${f.sym}|5m|${s.dir}`;
      if (state.sent[key] && s.triggerBarTime - state.sent[key] < config.cooldownBars * 5 * 60e3) continue;
      finalize(s, await B.futuresExtras(f.sym, '5m'));
      if (!scoreOk(s)) continue; // düşük işlem skoru (BTC/ETH hariç)
      const ch = channelFor(s);
      tick ||= await B.tickers24h().catch(() => new Map());
      const t = tick.get(f.sym);
      if (!(await sendSignal(s, ch, formatSignal(s, { tickSize: 0, quoteVolume: t?.quoteVolume ?? NaN, changePct: t?.changePct ?? 0 }), signalButtons(s), state, key, s.triggerBarTime))) continue;
      sent5++;
      console.log(`  [${f.group}] ${f.sym} 5m ${s.dir === 1 ? 'LONG' : 'SHORT'} sinyal onay 4/4`);
    } catch (e) {
      console.log(`${f.sym} 5dk: ${e.message}`);
    }
  }
  sent += sent5;

  console.log(`Hızlı tarama: ${groupOf.size} sembol · 5dk sinyal onay: ${sent5} · erken pump/dump: ${hits.length} · gönderilen: ${sent} · ${((Date.now() - started) / 1000).toFixed(1)} sn`);
  if (sent && !config.dryRun) saveState(state);
}

main().catch((e) => { console.error(e); process.exit(1); });
