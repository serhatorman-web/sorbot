import { config, TF_MS, TREND_TFS, GROUP_BENCHMARK, INVERSE_SYMBOLS, GROUP_LABEL } from './config.js';
import * as B from './binance.js';
import { compute, evaluate, finalize, scoreOk } from './analyze.js';
import { formatSignal, send, channelFor, chatTitle, signalButtons } from './telegram.js';
import { loadSymbols, loadState, saveState, recordSignal, saveJson } from './symbols.js';
import { closeCheck } from './closecheck.js';
import { ensureChannels } from './channels.js';
import { sendSignal } from './pending.js';
import { avciTara, avciBilgi, avciMasa, masaBilgi, AV_COOL } from './avci-canli.js';
import { haberRadar, sonDakika, turkce } from './haber.js';

// Canlı (mum içi) mod: açık mum da hesaba katılır → sinyal onay mum KAPANMADAN oluştuğu dakika gönderilir.
// fast.js her dakika SORBOT_LIVE=1 ile çağırır; normal mod her 15dk mum kapanışında çalışır.
// Tekrar anahtarı: 2. sistem (SSL) kendi anahtarını kullanır, Supertrend sinyalini engellemez
const sigKey = (s) => `${s.symbol}|${s.tf}|${s.dir}${s.src ? '|' + s.src : ''}`;
const LIVE = process.argv.includes('--canli') || process.env.SORBOT_LIVE === '1';

async function loadAll(symbol) {
  const inds = {};
  for (const tf of TREND_TFS) inds[tf] = compute(await B.klines(symbol, tf, undefined, LIVE));
  return inds;
}

async function sonDakikaGonder(state, tick) {
  state.haber ||= {};
  for (const [k, t] of Object.entries(state.haber)) if (t < Date.now() - 3 * 86400e3) delete state.haber[k];
  const ilk = !Object.keys(state.haber).length; // ilk çalışmada geçmiş birikimi yağdırma: son 30 dk
  const liste = (await sonDakika(ilk ? 30 : 90)).filter((h) => !state.haber[h.baslik.toLowerCase()]);
  // Haberler "SORBOT Haber" kanalına (kullanıcı 05.12 gece); kanal henüz bulunmadıysa eskisi gibi sinyal kanallarına
  const kanallar = config.channels.HABER ? [config.channels.HABER] : [...new Set(Object.entries(config.channels).filter(([k, v]) => k !== 'HABER' && v).map(([, v]) => v))];
  if (!kanallar.length && config.telegramChatId) kanallar.push(config.telegramChatId);
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fmt = (p) => (p >= 1000 ? p.toLocaleString('en-US', { maximumFractionDigits: 0 }) : p.toPrecision(4));
  for (const h of liste.slice(0, 3)) { // bir taramada en fazla 3 haber
    state.haber[h.baslik.toLowerCase()] = Date.now();
    const tr = await turkce({ ...h, tur: h.yon < 0 ? 'kripto-olumsuz' : h.yon > 0 ? 'kripto-olumlu' : 'makro' });
    const etki = h.yon < 0 ? '🔴 Piyasa için olumsuz olabilir (satış baskısı riski)' : h.yon > 0 ? '🟢 Piyasa için olumlu olabilir' : '⚪ Etkisi belirsiz, oynaklık artabilir';
    const fiy = ['BTCUSDT', 'ETHUSDT'].map((s) => tick.get(s)).map((t, i) => (t ? `${i ? 'ETH' : 'BTC'} ${fmt(t.last)}$ (24s ${t.changePct >= 0 ? '+' : ''}${t.changePct.toFixed(1)}%)` : null)).filter(Boolean).join(' · ');
    const msg = `🚨 <b>SON DAKİKA · ÖNEMLİ HABER</b>${h.sert ? ' ⚠️' : ''}\n\n` +
      `📰 <b>${esc(tr)}</b>\n<i>${esc(h.baslik)}</i>\n\n` +
      `🏷 Konu: ${esc(h.konu)}\n📊 Olası etki: ${etki}\n` + (fiy ? `💰 Şu an: ${fiy}\n` : '') +
      `🕒 ${new Date(h.zaman).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })} · ${esc(h.kaynak)}` + (h.link ? ` · <a href="${esc(h.link)}">Habere git</a>` : '');
    for (const ch of kanallar) try { await send(msg, ch); } catch (e) { console.log(`son dakika gönderilemedi (${ch}): ${e.message}`); }
  }
  if (liste.length) console.log(`Son dakika haber: ${Math.min(3, liste.length)} gönderildi`);
}

export async function main() {
  const started = Date.now();
  await ensureChannels(); // yeni kanalları adından bul (state okunmadan önce: sent.json'a yazar)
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
      if (LIVE) return;
      process.exit(1);
    }
    console.error('❌ Binance verisi alınamadı: ' + e.message);
    if (LIVE) return; // canlı modda hata uyarısını normal tarama verir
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
  const AV = config.signalSystems.includes('av') && !LIVE; // General AVCI sadece mum kapanışı taramasında
  const MASA = (config.signalSystems.includes('ssl') || config.signalSystems.includes('tf')) && !LIVE; // SSL ve TrendFlex sinyallerine ajanlar masası bilgisi (kullanıcı 05.12 akşam)
  const allInds = new Map(); // avcı için tüm coinlerin göstergeleri (piyasa ısı haritası ve tarama)
  await B.pool(symbols, config.concurrency, async (sym) => {
    try {
      const group = groupOf.get(sym);
      const b = GROUP_BENCHMARK[group];
      const bench = b ? benchData[b.symbol] : null;
      const inds = benchData[sym] || (await loadAll(sym));
      if (AV || MASA) allInds.set(sym, { ...inds, _opts: { group, b, bench } });
      const opts = { group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(sym), isBench: !!b && b.symbol === sym };
      for (const tf of config.entryTimeframes) for (const src of config.signalSystems) {
        if (src === 'av') continue; // avcı tetikleri aşağıda tüm coinler yüklendikten sonra
        if ((src === 'ssl' || src === 'tf' || src === 'ax' || src === 'bx') && !config.stMainTfs.includes(tf)) continue;
        // "Mum 5 dk'dan önce kapandıysa bayat" kontrolü taramanın BAŞLADIĞI ana göre: 152 coin yüklenirken sıranın
        // sonundakiler 5 dk'yı geçip düşüyordu → komutan "GELMEYEN SİNYAL" diyordu (05.12: ALGO, AKE, EUL, BTC 1sa, AMD 4sa…)
        const s = evaluate(sym, tf, inds, bench, { ...opts, src, ...(LIVE ? {} : { now: started }) });
        if (s && LIVE) {
          // Canlı modda sadece AÇIK mumda oluşan sinyal onayı (kapanmış mumlar normal taramada gönderildi)
          if (s.triggerBarTime + TF_MS[tf] <= Date.now() || !s.fullConf) continue;
          // Supertrend dönüşü mum içinde gelip gidebilir: sadece mum kapanışında (normal tarama) gönderilir
          if (s.stMain) continue;
          s.live = true;
        }
        if (s) candidates.push(s);
      }
    } catch (e) {
      console.log(`${sym}: ${e.message}`);
    }
  });

  // General AVCI: tüm coinler yüklendikten sonra (piyasa ısı haritası için) her coini iki yönde puanla
  if (AV) {
    try {
      const btc = benchData.BTCUSDT || allInds.get('BTCUSDT') || (await loadAll('BTCUSDT'));
      const inds = new Map([...allInds].map(([k, v]) => { const { _opts, ...rest } = v; void _opts; return [k, rest]; }));
      const found = await avciTara(inds, btc, B.pool);
      let haber = []; if (found.length) try { haber = await haberRadar(24); } catch (e) { console.log(`haber radarı: ${e.message}`); }
      let gecen = 0;
      for (const a of found) {
        const v = allInds.get(a.symbol); const o = v._opts;
        const s = evaluate(a.symbol, a.tf, inds.get(a.symbol), o.bench, { group: o.group, benchName: o.b ? o.b.name : null, inverse: INVERSE_SYMBOLS.has(a.symbol), isBench: !!o.b && o.b.symbol === a.symbol, src: 'av', avci: a });
        // Ajanlar masası avcının önünde (kullanıcı 05.12): sadece masanın onayladığı setuplar gider
        if (s) { const m = avciMasa(a, s.stopPct, haber); a.masa = m; if (m.gecti) { gecen++; candidates.push(s); } }
        delete a.f; // özellikler sinyal kaydına yazılmasın
      }
      console.log(`Ajanlar masası: ${found.length} avcı setupından ${gecen} onaylandı`);
    } catch (e) { console.log(`avcı taraması hatası: ${e.message}`); }
  }

  // Tekrar/cooldown filtresi + ön eleme (vadeli verileri en fazla 10 puan ekler)
  const fresh = candidates.filter((s) => {
    const key = sigKey(s);
    const last = state.sent[key];
    // Supertrend/SSL: her al/sat etiketi gider (sadece aynı mum ikinci kez gönderilmez)
    // General AVCI: aynı coin/yönde art arda sinyal yok (testteki bekleme süresi)
    return !(last && s.triggerBarTime - last < (s.src === 'av' ? (s.avci?.kaynak === 'ssl' ? 1 : AV_COOL[s.tf]) : s.stMain ? 1 : config.cooldownBars) * TF_MS[s.tf]);
  });
  // Çoklu onay tek başına çok sık oluşuyor (testte günde yüzlerce), bu yüzden normal 75 barajı ve üst trend filtresi uygulanır
  // Güçlü çoklu onay (≥5/6 gösterge birden) trend dönüşünün başında olabilir → ayrı baraj (CONF_MIN_SCORE)
  // 6/6 tam onayda puan barajı yok (kullanıcının kurulumu: yuvarlak + 5 göstergenin hepsi AL/SAT)
  const minOf = (s) => Math.min(config.minScore,
    s.fullConf ? 0 : Infinity,
    s.strongConf ? config.confMinScore : Infinity,
    s.supertrend ? config.stMinScore : Infinity);
  fresh.forEach((s) => finalize(s, null));
  const pre = fresh.filter((s) => s.score + 6 >= minOf(s));

  const finals = [];
  await B.pool(pre, 6, async (s) => {
    const ex = await B.futuresExtras(s.symbol, s.tf);
    finalize(s, ex);
    // Supertrend ve SSL al-sat'ta işlem skoru barajı yok: her sinyal gider, skor mesajda gerçek değeriyle görünür (kullanıcı 02.12)
    // TrendFlex (ana sinyal, 03.12), SSL ve Supertrend: barajsız (kullanıcı 03.12 akşam 'barajı kaldır': ALGO 09:30 skor 29 → +%27; SSL dönüşü göstergelerden önce yakalıyor)
    if (s.score >= minOf(s) && (s.src === 'ssl' || s.src === 'tf' || s.src === 'ax' || s.src === 'bx' || s.src === 'av' || s.stMain || scoreOk(s))) finals.push(s);
  });
  // Aynı coinde güçlü çoklu onay varsa ters yöndeki sinyalleri gönderme (ör. 15dk 6/6 LONG varken 1sa Supertrend SHORT)
  for (const s of finals.filter((x) => x.strongConf)) {
    for (let j = finals.length - 1; j >= 0; j--) if (finals[j].symbol === s.symbol && finals[j].dir !== s.dir && !finals[j].strongConf) finals.splice(j, 1);
  }
  // Çoklu onay ve Supertrend dönüşleri önce, sonra puana göre
  finals.sort((a, b) => (b.confluence + b.supertrend) - (a.confluence + a.supertrend) || b.score - a.score);
  // Kota grup başına: kripto sinyalleri Nasdaq/Emtia sinyallerini bastırmasın
  const used = {};
  const toSend = finals.filter((s) => { const c = channelFor(s) + (s.src || ''); return !config.maxSignalsPerRun || (used[c] = (used[c] || 0) + 1) <= config.maxSignalsPerRun; });

  // Avcı sinyallerine 30 günlük vadeli veriler (büyük oyuncu L/S, likidasyon, açık pozisyon) ve haber radarı (mesajda bilgi olarak)
  if (MASA) try {
    const ss = toSend.filter((s) => s.src === 'ssl' || s.src === 'tf');
    if (ss.length) { const im = new Map([...allInds].map(([k, v]) => { const { _opts, ...rest } = v; void _opts; return [k, rest]; }));
      await masaBilgi(ss, im, benchData.BTCUSDT || im.get('BTCUSDT') || (await loadAll('BTCUSDT'))); }
  } catch (e) { console.log(`masa bilgi hatası: ${e.message}`); }
  try { await avciBilgi(toSend.filter((s) => s.avci), B.get); } catch (e) { console.log(`avcı bilgi hatası: ${e.message}`); }
  let sendErrors = 0;
  for (const s of toSend) {
    const t = tick.get(s.symbol);
    const msg = formatSignal(s, { tickSize: info.get(s.symbol).tickSize, quoteVolume: t.quoteVolume, changePct: t.changePct });
    try {
      // Hız sınırı vb. hatada sinyal sıraya girer, fast.js her dakika tekrar dener (15 dk beklemez)
      if (!(await sendSignal(s, channelFor(s), msg, signalButtons(s), state, sigKey(s), s.triggerBarTime))) sendErrors++;
    } catch (e) {
      sendErrors++;
      console.error(`❌ Telegram'a gönderilemedi ${s.symbol}: ${e.message}`);
    }
  }

  // Elle başlatılan çalıştırmada (Run workflow) Telegram'a durum özeti gönder
  if (!LIVE && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const chans = [];
    for (const [k, id] of Object.entries(config.channels)) chans.push(`${k}: ${(await chatTitle(id)) ?? '❌ erişilemedi'}`);
    const best = [...fresh].sort((a, b) => b.score - a.score).slice(0, 3)
      .map((s) => `${s.symbol} ${s.tf} ${s.dir === 1 ? 'LONG' : 'SHORT'} (${s.score})`).join(', ');
    await send(
      `🤖 <b>SORBOT tarama özeti</b>\n` +
      `Taranan sembol: ${symbols.length} / ${wanted.length} (${Object.entries(perGroup).map(([g, n]) => `${GROUP_LABEL[g] || g} ${n}`).join(' · ')})\n` +
      `Tetikli aday: ${candidates.length} · Puan≥${config.minScore}: ${finals.length} · Gönderilen: ${toSend.length - sendErrors}\n` +
      (best ? `En yüksek adaylar: ${best}\n` : '') +
      `Binance bağlantısı ✅ · Telegram bağlantısı ✅\n` +
      `Kanallar: ${chans.join(' · ')}`,
    );
  }
  if (sendErrors) process.exitCode = 1;

  // 🚨 SON DAKİKA · ÖNEMLİ HABER (kullanıcı 05.12): kuantum/yapay zekâ şifre tehdidi, Nvidia çöküşü, büyük hack, FED, savaş vb.
  // Her taramada son 90 dk'ya bakar, aynı haber bir kez gider (state.haber), tüm sinyal kanallarına ayrı mesaj.
  if (!LIVE) try { await sonDakikaGonder(state, tick); } catch (e) { console.log(`son dakika haber: ${e.message}`); }

  // Erken uyarı olarak giden sinyallerin mumu kapandıysa: onay korundu mu, bozuldu mu → sinyalin altına cevap
  // Kullanıcı (01.12 22:45): kapanış uyarıları gelmesin → varsayılan kapalı, CLOSE_CHECK=true ile açılır
  if (!LIVE && process.env.CLOSE_CHECK === 'true') {
    try { const n = await closeCheck(); if (n) console.log(`Kapanış kontrolü: ${n} sinyal`); } catch (e) { console.log(`kapanış kontrolü hatası: ${e.message}`); }
  }

  console.log(`Aday: ${candidates.length} · Taze: ${fresh.length} · Puan≥${config.minScore}: ${finals.length} · Gönderilen: ${toSend.length} · ${((Date.now() - started) / 1000).toFixed(1)} sn`);
  for (const s of finals) console.log(`  [${s.group}] ${s.symbol} ${s.tf} ${s.dir === 1 ? 'LONG' : 'SHORT'}${s.supertrend ? ' [ST]' : ''}${s.confluence ? ' [ONAY]' : ''} skor=${s.score} ${JSON.stringify(s.parts)} ceza=${s.penalty}`);
  if (!config.dryRun) {
    saveState(state);
    if (LIVE) return;
    // Komutan için kalp atışı: saatte bir değişir (her taramada commit olmasın diye saate yuvarlanır)
    // lastScan: her tam taramada (15 dk) güncellenir → komutan tarayıcının takıldığını 30 dk içinde anlar
    saveJson('health.json', { lastLoop: new Date(Math.floor(Date.now() / 60e3) * 60e3).toISOString(), lastScanHour: new Date(Math.floor(Date.now() / 3600e3) * 3600e3).toISOString(), lastScan: new Date(Math.floor(Date.now() / 900e3) * 900e3).toISOString(), symbols: symbols.length });
  }
}

if (!LIVE || process.argv[1]?.endsWith('index.js')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
