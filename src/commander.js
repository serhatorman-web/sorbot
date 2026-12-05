// 🛡️ KOMUTAN: sistemin başında durur.
//  1) Sağlık: tarama işi çalışıyor mu, takıldı mı, hata veriyor mu, Binance ve Telegram ayakta mı → sorun varsa uyarır,
//     tarama işi hiç çalışmıyorsa kendisi yeniden başlatır.
//  2) Sinyal takibi: gönderilen her sinyalin TP1/TP2/TP3/stop durumunu izler, olunca sinyalin altına cevap yazar.
//  3) Günlük rapor: her gece 00:00'da (TR) son 24 saatin sonuçlarını ve sistem durumunu ana sohbete gönderir.
// Kullanım: node src/commander.js [--dry] [--rapor]   (GitHub'da her 15 dk "komutan.yml" ile çalışır)
import { config, TF_MS, TF_LABEL, GROUP_LABEL, TREND_TFS, GROUP_BENCHMARK, INVERSE_SYMBOLS } from './config.js';
import { compute, evaluate, finalize, scoreOk } from './analyze.js';
import * as B from './binance.js';
import { send, chatTitle, formatSignal, channelFor, signalButtons } from './telegram.js';
import { loadJson, saveJson } from './symbols.js';
import { supertrend } from './indicators.js';
import { ssl } from './ssl.js';
import { trendflex } from './trendflex.js';
import { apex } from './apex.js';
import { bxtrender } from './bxtrender.js';
import { loadSymbols } from './symbols.js';
import { ensureChannels } from './channels.js';
import { masaBilgi, avciBilgi } from './avci-canli.js';

const TF5 = { ...TF_MS, '5m': 5 * 60e3 };
const TFL = { ...TF_LABEL, '5m': '5dk' };
// Sinyalin takip süresi (bu kadar mumda sonuç çıkmazsa "süre doldu")
const MAX_BARS = { '5m': 144, '15m': 96, '1h': 72, '4h': 42 };
// Supertrend sinyali ters dönüşe kadar açık kalır (testte ort. ~45 mum)
const MAX_BARS_FLIP = { '15m': 384, '1h': 240, '4h': 120 };
const now = Date.now();
const fmtTime = (t) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(t));
const pctOf = (s, price) => (((price - s.entry) / s.entry) * 100 * s.dir);
const sign = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`;
const dec = (p) => (p >= 1000 ? 2 : p >= 1 ? 4 : 6);

const repo = process.env.GITHUB_REPOSITORY;
const gh = async (pathname, opts = {}) => {
  const res = await fetch(`https://api.github.com/repos/${repo}${pathname}`, {
    signal: AbortSignal.timeout(20000),
    ...opts,
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'sorbot-komutan', ...(opts.headers || {}) },
  });
  if (!res.ok && res.status !== 204) throw new Error(`GitHub API ${pathname} HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
};

// ---------- 1) SAĞLIK ----------
async function healthCheck(track) {
  const issues = [];
  const info = {};
  // Tarama işi (sorbot.yml)
  if (repo && process.env.GITHUB_TOKEN) {
    try {
      const runs = (await gh('/actions/workflows/sorbot.yml/runs?per_page=10')).workflow_runs || [];
      const active = runs.find((r) => r.status === 'in_progress');
      const queued = runs.find((r) => r.status === 'queued' || r.status === 'waiting' || r.status === 'pending');
      // Takılma kontrolü: iş "çalışıyor" görünse de 15 dk'da bir yazılan tam tarama kaydı 20 dk'dır gelmiyorsa
      // iş takılmıştır (ör. 01.12 21:18–22:15 hiç sinyal gitmedi) → iptal et ve yeniden başlat
      const hb = loadJson('health.json', null);
      const hbT = Date.parse(hb?.lastScan || hb?.lastScanHour || 0);
      // 20 dk: komutan :07/:22/:37/:52'de bakar → takılma en geç ~20 dk'da yakalanır (02.12 16:17 TR takılması 35 dk sürmüştü)
      const stuck = active && now - Date.parse(active.run_started_at) > 20 * 60e3 && now - hbT > 20 * 60e3;
      if (stuck) {
        info.scanner = `❌ Tarama işi #${active.run_number} takıldı (son tam tarama ${fmtTime(hbT)})`;
        issues.push(`Tarama işi #${active.run_number} takılmıştı (son tam tarama ${fmtTime(hbT)}) → komutan iptal edip yeniden başlattı`);
        if (!config.dryRun) {
          await gh(`/actions/runs/${active.id}/cancel`, { method: 'POST' }).catch((e) => console.log(`iptal edilemedi: ${e.message}`));
          await gh('/actions/workflows/sorbot.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { otomatik: 'true' } }) });
        }
      } else if (active) {
        const ageH = (now - Date.parse(active.run_started_at)) / 3600e3;
        info.scanner = `✅ Tarama işi çalışıyor (#${active.run_number}, ${ageH.toFixed(1)} saattir)`;
        if (ageH > 6.2) issues.push(`Tarama işi #${active.run_number} 6 saati aştı, takılmış olabilir`);
      } else if (queued) {
        info.scanner = `⏳ Tarama işi sırada (#${queued.run_number})`;
      } else {
        info.scanner = '❌ Tarama işi çalışmıyor';
        issues.push('Tarama işi çalışmıyordu → komutan yeniden başlattı');
        if (!config.dryRun) await gh('/actions/workflows/sorbot.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
      }
      const recentFail = runs.filter((r) => r.conclusion === 'failure' && now - Date.parse(r.updated_at) < 3 * 3600e3);
      if (recentFail.length) issues.push(`Son 3 saatte ${recentFail.length} tarama işi hata ile bitti (#${recentFail.map((r) => r.run_number).join(', #')})`);
    } catch (e) {
      issues.push(`GitHub durumu okunamadı: ${e.message}`);
    }
  } else info.scanner = 'ℹ️ GitHub durumu kontrol edilmedi (yerel çalıştırma)';

  // Kalp atışı: tam tarama en son ne zaman yapıldı (index.js saatte bir yazar)
  const hb = loadJson('health.json', null);
  if (hb?.lastScanHour) {
    const ageH = (now - Date.parse(hb.lastScanHour)) / 3600e3;
    info.heartbeat = `${ageH < 2 ? '✅' : '❌'} Son tam tarama: ${fmtTime(Date.parse(hb.lastScanHour))} civarı · ${hb.symbols} sembol`;
    if (ageH >= 2) issues.push(`2 saattir tam tarama kaydı yok (son: ${fmtTime(Date.parse(hb.lastScanHour))})`);
  }

  // Binance
  try {
    const k = await B.klines('BTCUSDT', '5m', 3);
    info.binance = `✅ Binance verisi geliyor (BTC ${k.livePrice})`;
  } catch (e) {
    info.binance = '❌ Binance verisi alınamıyor';
    issues.push(`Binance verisi alınamıyor: ${e.message}`);
  }

  // Telegram kanalları
  if (config.telegramToken) {
    const bad = [];
    // Geçici ağ hatasında yanlış alarm vermesin: erişilemeyen kanal 10 sn sonra bir kez daha denenir
    const notFound = await ensureChannels({ save: false }); // komutan sent.json'a yazmaz (git pull'u bozmasın)
    const NAMES = { H1H4: 'SORBOT 1sa Sinyal', H4: 'SORBOT 4sa Sinyal', M15: 'SORBOT 15dk Sinyal', BTCETH: 'SORBOT BTC-ETH 15dk', BE1: 'SORBOT BTC-ETH 1sa', BE4: 'SORBOT BTC-ETH 4sa' };
    if (notFound.length) issues.push(`Kanal bulunamadı: ${notFound.map((k) => NAMES[k]).join(', ')} → botu kanala yönetici olarak ekleyip kanala bir mesaj yazın (o zamana kadar sinyaller ana sohbete gidiyor)`);
    for (const [k, id] of Object.entries(config.channels)) {
      if (!id) continue;
      if (await chatTitle(id)) continue;
      await new Promise((r) => setTimeout(r, 10000));
      if (!(await chatTitle(id))) bad.push(k);
    }
    info.telegram = bad.length ? `❌ Erişilemeyen kanal: ${bad.join(', ')}` : `✅ Telegram: ${Object.keys(config.channels).length}/${Object.keys(config.channels).length} kanal erişilebilir`;
    if (bad.length) issues.push(`Telegram kanalına erişilemiyor: ${bad.join(', ')}`);
  }

  // Uyarılar: aynı sorun için en fazla 2 saatte bir
  track.alerts ||= {};
  const fresh = issues.filter((m) => !(track.alerts[m] && now - track.alerts[m] < 2 * 3600e3));
  if (fresh.length) {
    await send(`🛡️ <b>KOMUTAN UYARISI</b>\n${fresh.map((m) => `⚠️ ${m}`).join('\n')}\n\n${Object.values(info).join('\n')}`);
    for (const m of fresh) track.alerts[m] = now;
  }
  for (const k of Object.keys(track.alerts)) if (now - track.alerts[k] > 86400e3) delete track.alerts[k];
  return { issues, info };
}

// ---------- 2) SİNYAL TAKİBİ ----------
const MAX_REPLIES = 80; // çalışma başına en fazla cevap (Telegram hız sınırı)
// Her sinyal 3 parça: TP1/TP2/TP3'te 1/3 kapanır, TP1 sonrası stop girişe çekilir (rapordaki R hesabı buna göre)
async function trackSignals(track) {
  const db = loadJson('signals.json', { signals: [] });
  track.signals ||= {};
  const open = db.signals.filter((s) => !(track.signals[s.id]?.closed));
  // Aynı sembol + zaman dilimi için mumlar bir kez çekilir (sinyal sayısı binleri buldu, 03.12)
  const needOf = (s) => Math.min(1000, Math.ceil((now - s.sentAt) / TF5[s.tf]) + 3);
  const need = {}; for (const s of open) if (s.exit !== 'flip') { const k = `${s.symbol}|${s.tf}`; need[k] = Math.max(need[k] || 0, needOf(s)); }
  const kc = {}; const kl = (sym, tf) => (kc[`${sym}|${tf}`] ||= B.klines(sym, tf, need[`${sym}|${tf}`]));
  await B.pool(open, 4, async (s) => {
    const st = (track.signals[s.id] ||= { hit: 0, closed: false, events: [] });
    try {
      const tfms = TF5[s.tf];
      if (s.exit === 'flip') { await trackFlip(s, st, tfms); return; }
      const k = await kl(s.symbol, s.tf);
      // Sinyalden sonra kapanan ve daha önce işlenmemiş mumlar (+ şu anki fiyat, kaydedilmeden)
      const bars = [];
      for (let i = 0; i < k.t.length; i++) {
        if (k.t[i] + tfms > s.sentAt && k.t[i] > (st.lastT || 0)) bars.push({ t: k.t[i], h: k.h[i], l: k.l[i], c: k.c[i], closed: true });
      }
      bars.push({ t: now, h: k.livePrice, l: k.livePrice, c: k.livePrice, closed: false });
      let stop = st.hit > 0 ? s.entry : s.sl;
      for (const b of bars) {
        if (st.closed) break;
        if (b.closed) st.lastT = b.t;
        const hi = s.dir === 1 ? b.h : b.l; // lehte uç
        const lo = s.dir === 1 ? b.l : b.h; // aleyhte uç
        // Aynı mumda hem stop hem TP varsa temkinli: önce stop sayılır
        if (s.dir === 1 ? lo <= stop : lo >= stop) {
          st.closed = true;
          st.result = st.hit === 0 ? 'stop' : 'basabas';
          st.events.push({ type: st.result, t: b.t, at: now });
          break;
        }
        while (st.hit < s.tps.length && (s.dir === 1 ? hi >= s.tps[st.hit] : hi <= s.tps[st.hit])) {
          st.hit++;
          st.events.push({ type: `tp${st.hit}`, t: b.t, at: now });
          stop = s.entry;
          if (st.hit === s.tps.length) { st.closed = true; st.result = 'tp3'; }
        }
      }
      if (!st.closed && (now - s.sentAt) / tfms >= (MAX_BARS[s.tf] || 96)) {
        st.closed = true; st.result = 'sure'; st.lastPct = pctOf(s, k.livePrice);
        st.events.push({ type: 'sure', t: now, at: now });
      }
      st.lastPrice = k.livePrice;
    } catch (e) {
      console.log(`${s.symbol}: takip hatası ${e.message}`);
    }
  });

  // Takip sonucu hemen kaydedilir: cevaplar uzun sürüp iş zaman aşımına düşse de ilerleme kaybolmaz (03.12)
  if (!config.dryRun) saveJson('tracking.json', track);
  // Yeni olayları sinyalin altına cevap olarak yaz. 3 saatten eski olaylar cevapsız işaretlenir,
  // çalışma başına en fazla MAX_REPLIES cevap (birikmiş yüzlerce cevap komutanı kilitliyordu, 02.12)
  let sent = 0;
  for (const s of db.signals) {
    const st = track.signals[s.id];
    if (!st) continue;
    st.reported ||= [];
    const side = s.dir === 1 ? 'LONG' : 'SHORT';
    const head = `#${s.symbol} ${TFL[s.tf]} ${side}`;
    for (const ev of st.events) {
      const key = `${ev.type}`;
      if (st.reported.includes(key)) continue;
      if (now - ev.t > 3 * 3600e3 + (TF5[s.tf] || 0)) { st.reported.push(key); continue; } // olay mumu 3 saatten eski
      // Kullanıcı 03.12: sinyallerin altına sonuç cevabı yazılmaz (takip sürer; saatlik ve günlük rapor bu kayıttan)
      if (!config.resultReplies) { st.reported.push(key); continue; }
      if (sent >= MAX_REPLIES) continue;
      let text = null;
      const n = Number(ev.type.slice(2));
      if (ev.type.startsWith('tp')) {
        const p = pctOf(s, s.tps[n - 1]);
        text = n === 1 ? `✅ <b>TP1 vuruldu</b> · ${head} · ${sign(p)}\n🔒 Stopu girişe (${s.entry.toFixed(dec(s.entry))}) çek, risk sıfır`
          : n === 2 ? `🎯 <b>TP2 vuruldu</b> · ${head} · ${sign(p)}`
            : `🏆 <b>TP3 vuruldu, işlem tamam</b> · ${head} · ${sign(p)}`;
      } else if (ev.type === 'stop') text = `🛑 <b>Stop oldu</b> · ${head} · ${sign(-s.stopPct)}`;
      else if (ev.type === 'basabas') text = `⚖️ <b>Girişten kapandı</b> · ${head} · TP${st.hit} sonrası fiyat girişe döndü, kâr alınan kısım cepte`;
      else if (ev.type === 'donus') text = `🔄 <b>Supertrend döndü → çık</b> · ${head} · sonuç ${sign(st.pct ?? 0)}`;
      else if (ev.type === 'sure') text = `⌛ <b>Takip süresi doldu</b> · ${head} · son fiyat ${sign(st.lastPct ?? 0)}`;
      if (text) {
        // Seviyeler (kullanıcı 02.12): giriş, her TP fiyatı (✅ vuruldu / ⏳ bekleniyor) ve stop
        const d = dec(s.entry);
        if (s.exit === 'flip') {
          const lvF = [`💰 Giriş <code>${s.entry.toFixed(d)}</code>`, `🚪 Çıkış <code>${(st.exitPrice ?? st.last ?? s.entry).toFixed(d)}</code> (${sign(st.pct ?? st.lastPct ?? 0)})`];
          try {
            await send(`🛡️ ${text}\n${lvF.join('\n')}\n🕒 ${fmtTime(ev.t)}`, s.chatId || config.telegramChatId, s.messageId || null);
            st.reported.push(key); sent++;
            if (sent % 10 === 0 && !config.dryRun) saveJson('tracking.json', track);
          } catch (e) { console.log(`cevap gönderilemedi: ${e.message}`); }
          continue;
        }
        const hitNow = ev.type.startsWith('tp') ? n : st.hit;
        const stopNow = hitNow > 0 ? s.entry : s.sl;
        const lv = [`💰 Giriş <code>${s.entry.toFixed(d)}</code>`,
          ...s.tps.map((tp, j) => `${j < hitNow ? '✅' : '⏳'} TP${j + 1} <code>${tp.toFixed(d)}</code> (${sign(pctOf(s, tp))})`),
          `🛑 Stop <code>${stopNow.toFixed(d)}</code>${hitNow > 0 ? ' (girişe çekildi)' : ` (${sign(-s.stopPct)})`}`];
        try {
          await send(`🛡️ ${text}\n${lv.join('\n')}\n🕒 ${fmtTime(ev.t)}`, s.chatId || config.telegramChatId, s.messageId || null);
          st.reported.push(key); sent++;
          if (sent % 10 === 0 && !config.dryRun) saveJson('tracking.json', track);
        } catch (e) { console.log(`cevap gönderilemedi: ${e.message}`); }
      }
    }
  }
  // 10 günden eski takip kayıtlarını temizle
  const ids = new Set(db.signals.map((s) => s.id));
  for (const id of Object.keys(track.signals)) if (!ids.has(id)) delete track.signals[id];
  return db.signals;
}

// Supertrend sinyali: kapanmış mumlarda Supertrend ters yöne dönünce kapanış fiyatından çık
async function trackFlip(s, st, tfms) {
  const since = Math.ceil((now - s.sentAt) / tfms);
  const after = s.trigT ?? s.sentAt - tfms; // sinyal mumunun açılışı
  // Yeni kapanmış mum yoksa Binance'e sorma (açık Supertrend sinyali çok olabilir, istek sınırı)
  if (st.lastT && now < st.lastT + 2 * tfms && since < (MAX_BARS_FLIP[s.tf] || 240)) return;
  // Supertrend: son işlenen mumdan itibaren + 150 mum ısınma (TradingView ile aynı sonuç)
  const fromT = Math.max(after, st.lastT || 0);
  const k = await B.klines(s.symbol, s.tf, Math.min(1000, Math.ceil((now - fromT) / tfms) + 150));
  const sd = supertrend(k.h, k.l, k.c, 10, 3).dir;
  for (let i = 1; i < k.t.length; i++) {
    if (k.t[i] <= after || k.t[i] <= (st.lastT || 0)) continue;
    st.lastT = k.t[i];
    if (sd[i] === -s.dir) {
      st.closed = true; st.result = 'donus'; st.exitPrice = k.c[i]; st.pct = pctOf(s, k.c[i]);
      st.events.push({ type: 'donus', t: k.t[i] + tfms, at: now });
      break;
    }
  }
  st.lastPrice = k.livePrice; st.lastPct = pctOf(s, k.livePrice);
  if (!st.closed && since >= (MAX_BARS_FLIP[s.tf] || 240)) {
    st.closed = true; st.result = 'sure'; st.events.push({ type: 'sure', t: now, at: now });
  }
}

// R sonucu (3 parçalı yönetim): stop −1R; TP'ler 1/3 parça; TP1 sonrası girişten kapanan kısım 0
function resultR(s, st) {
  if (!st) return 0;
  if (s.exit === 'flip') return ((st.closed && st.result === 'donus' ? st.pct : st.lastPct) ?? 0) / s.stopPct;
  const risk = Math.abs(s.entry - s.sl) || 1;
  const parts = s.tps.slice(0, st.hit).reduce((a, tp) => a + Math.abs(tp - s.entry) / risk / 3, 0);
  if (st.result === 'stop') return -1;
  if (st.result === 'sure') return parts + (((st.lastPct ?? 0) / s.stopPct) * (3 - st.hit)) / 3;
  if (!st.closed) return parts + (((pctOf(s, st.last ?? s.entry)) / s.stopPct) * (3 - st.hit)) / 3;
  return parts;
}

// Gelmeyen sinyali komutan kendisi gönderir: mumlar sinyal mumunun kapanışında kesilir, tarayıcıyla aynı evaluate çalışır
// Sinyal mumunun kapanış anındaki tam sinyal (tarayıcıyla aynı hesap); yoksa null
const benchCache = {};
async function signalAt(m, groupOf) {
  const closeT = m.t + TF_MS[m.tf];
  const load = async (sym) => { const inds = {}; for (const tf of TREND_TFS) { const k = await B.klines(sym, tf); const n = k.t.filter((t) => t + TF_MS[tf] <= closeT).length;
    for (const key of Object.keys(k)) if (Array.isArray(k[key])) k[key] = k[key].slice(0, n); k.livePrice = k.c[n - 1]; inds[tf] = compute(k); } return inds; };
  const group = groupOf.get(m.sym); const b = GROUP_BENCHMARK[group];
  const inds = await load(m.sym);
  const bench = b ? (b.symbol === m.sym ? inds : await (benchCache[`${b.symbol}|${closeT}`] ||= load(b.symbol))) : null;
  const s = evaluate(m.sym, m.tf, inds, bench, { group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(m.sym), isBench: !!b && b.symbol === m.sym, src: m.src, now: closeT + 60e3 });
  if (!s || s.dir !== m.dir || s.triggerBarTime !== m.t) return null;
  finalize(s, await B.futuresExtras(m.sym, m.tf).catch(() => null));
  // Gecikmeli sinyalde de ajanlar masası + likidasyon haritası bölümleri (kullanıcı 05.12: "bunlarda niye yok")
  if (s.src === 'ssl' || s.src === 'tf') try {
    const btc = m.sym === 'BTCUSDT' ? inds : await (benchCache[`BTCUSDT|${closeT}`] ||= load('BTCUSDT'));
    await masaBilgi([s], new Map([[m.sym, inds]]), btc); if (s.avci) await avciBilgi([s], B.get);
  } catch (e) { console.log('gecikmeli masa bilgi', m.sym, e.message); }
  return s;
}

async function lateSend(m, s, info, tick) {
  const closeT = m.t + TF_MS[m.tf];
  const t = tick.get(m.sym) || {};
  const hh = new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, timeStyle: 'short' }).format(new Date(closeT));
  const msg = `⏰ <b>GECİKMELİ SİNYAL</b> · mum ${hh}'te kapandı, komutan yakaladı · şu anki fiyat ${t.last ?? '-'}

` + formatSignal(s, { tickSize: info.get(m.sym)?.tickSize, quoteVolume: t.quoteVolume, changePct: t.changePct });
  await send(msg, channelFor(s), null, signalButtons(s));
  return true;
}

// ---------- 2b) KAÇAN SİNYAL KONTROLÜ (kullanıcı 03.12: "komutan kontrol etsin") ----------
// Her turda: son kontrolden bu yana kapanan 15dk/1sa/4sa mumlarında Supertrend dönüşü ve SSL Hybrid AL/SAT
// etiketlerini botla aynı formülle yeniden hesaplar, gönderilen sinyallerle karşılaştırır; gelmeyen varsa hemen bildirir.
const SYS = { st: 'SUPERTREND', ssl: 'SSL HYBRID', tf: 'TRENDFLEX', ax: 'MYTECI APEX', bx: 'B-XTRENDER', av: 'GENERAL AVCI' };
const AX_START = '2026-12-04T09:45:00.000Z'; // MyTeci Apex 2. ana sinyal yeniden açılışı (04.12): öncesi kaçan sayılmaz
const BX_START = '2026-12-04T09:30:00.000Z'; // B-Xtrender ana sinyal açılışı: öncesi kaçan sayılmaz
async function missedCheck(signals, track) {
  const to = now - 8 * 60e3; const from = Math.max(track.lastMissCheck ?? to - 3600e3, now - 3 * 3600e3);
  if (to <= from) return [];
  const tfs = config.entryTimeframes.filter((t) => config.stMainTfs.includes(t));
  const syms = [...loadSymbols().keys()]; const miss = []; let checked = 0;
  const sent = (sym, tf, dir, src, t0) => signals.some((s) => s.symbol === sym && s.tf === tf && s.kind === 'signal' && s.dir === dir &&
    (s.src || 'st') === src && (s.trigT === t0 || (s.sentAt >= t0 + TF_MS[tf] - 60e3 && s.sentAt <= t0 + 2 * TF_MS[tf] + 20 * 60e3)));
  await B.pool(syms, 6, async (sym) => {
    for (const tf of tfs) {
      try {
        const k = await B.klines(sym, tf);
        const n = k.c.length; if (n < 120) continue;
        const sd = supertrend(k.h, k.l, k.c, 10, 3).dir; const sg = ssl(k).signal; const tg = trendflex(k, config.tflexSens).signal; const ag = apex(k).signal; const bg = bxtrender(k).signal;
        for (let i = n - 1; i > 0; i--) {
          const closeT = k.t[i] + TF_MS[tf]; if (closeT <= from) break; if (closeT > to) continue;
          checked++;
          const list = [];
          if (config.signalSystems.includes('st') && sd[i] && sd[i - 1] === -sd[i]) list.push([sd[i], 'st']);
          if (config.signalSystems.includes('ssl') && sg[i]) list.push([sg[i], 'ssl']);
          // TrendFlex 03.12'de açıldı: açılıştan önce kapanan mumlar kaçan sayılmaz
          if (config.signalSystems.includes('tf') && tg[i] && closeT >= Date.parse('2026-12-04T12:15:00.000Z')) list.push([tg[i], 'tf']);
          // MyTeci Apex 2. ana sinyal 03.12 akşam açıldı (WaveTrend yerine)
          if (config.signalSystems.includes('ax') && ag[i] && closeT >= Date.parse(AX_START)) list.push([ag[i], 'ax']);
          if (config.signalSystems.includes('bx') && bg[i] && closeT >= Date.parse(BX_START)) list.push([bg[i], 'bx']);
          for (const [dir, src] of list) if (!sent(sym, tf, dir, src, k.t[i])) miss.push({ sym, tf, dir, src, t: k.t[i] });
        }
      } catch (e) { console.log('kaçan kontrol', sym, tf, e.message); }
    }
  });
  // SSL işlem skoru barajının (BTC/ETH hariç) bilerek elediği sinyaller "gelmeyen" sayılmaz
  const groupOf = loadSymbols(); let filtered = 0;
  await B.pool(miss, 4, async (m) => {
    try { m.sig = await signalAt(m, groupOf); } catch (e) { console.log('sinyal hesap', m.sym, e.message); }
    // SSL barajı 03.12 akşam kaldırıldı: baraja takılan sinyal yok, gelmeyen her SSL sinyali kaçan sayılır
  });
  const real = miss.filter((m) => !m.filtered);
  if (config.dryRun) for (const m of real) console.log("  kaçan:", m.sym, m.tf, SYS[m.src], m.dir, new Date(m.t + 3 * 36e5).toISOString().slice(5, 16), "skor", m.sig?.trade?.total);
  track.lastMissCheck = to;
  (track.missed ||= []).push(...real.map(({ sig, ...m }) => ({ ...m, at: now })));
  track.missed = track.missed.filter((m) => now - m.at < 26 * 3600e3);
  console.log(`Kaçan sinyal kontrolü: ${checked} mum, ${real.length} kaçan, ${filtered} skor barajıyla elenmiş`);
  if (real.length && !config.dryRun) {
    // Önce sinyalin kendisini kanala gönder (gecikmeli), sonra özet uyarı
    try {
      const [info, tick] = await Promise.all([B.exchangeInfo(), B.tickers24h()]);
      for (const m of real.slice(0, 40)) if (m.sig) m.late = await lateSend(m, m.sig, info, tick).catch((e) => { console.log('gecikmeli gönderim', m.sym, e.message); return false; });
    } catch (e) { console.log('gecikmeli gönderim hatası', e.message); }
  }
  const miss2 = real; if (miss2.length) { const miss = miss2;
    const hh = (t) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, timeStyle: 'short' }).format(new Date(t));
    const rows = miss.slice(0, 25).map((m) => `${m.dir === 1 ? '🟢' : '🔴'} #${m.sym.replace('USDT', '')} ${TFL[m.tf]} ${SYS[m.src]} ${m.dir === 1 ? 'AL' : 'SAT'} · ${hh(m.t)} mumu${m.late ? ' → kanala gönderildi' : ''}`);
    if (!config.dryRun) await send(['⚠️ <b>KOMUTAN: GELMEYEN SİNYAL</b>', 'Grafikte oluşan ama kanala gönderilmeyen sinyaller:', '', ...rows, ...(miss.length > 25 ? [`+${miss.length - 25} tane daha`] : [])].join('\n'));
    else console.log(rows.join('\n'));
  }
  return miss;
}

// ---------- 3) SAATLİK RAPOR (kullanıcı 03.12: "komutan saat başı sinyalleri kontrol etsin ve rapor versin") ----------
async function hourlyReport(signals, track, health, force) {
  const fmt = (o) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, ...o }).format(new Date(now));
  const hourTR = Number(new Intl.DateTimeFormat('en-GB', { timeZone: config.timezone, hour: '2-digit', hour12: false }).format(new Date(now)));
  const key = `${fmt({ dateStyle: 'short' })} ${hourTR}`;
  if (!force && (track.lastHourly === key || hourTR === 0)) return; // 00:00'da günlük rapor gider
  const H = 3600e3; const st = (s) => track.signals?.[s.id];
  const hh = (t) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, timeStyle: 'short' }).format(new Date(t));
  const sys = (s) => (s.kind !== 'signal' ? (s.kind === 'pump' ? 'Pump' : 'Dump') : s.src === 'ssl' ? 'SSL' : s.src === 'tf' ? 'TrendFlex' : s.src === 'ax' ? 'Apex' : s.src === 'bx' ? 'B-Xtrender' : s.src === 'av' ? 'Avcı' : 'Supertrend');
  const fresh = signals.filter((s) => now - s.sentAt < H);
  const bySys = {}; for (const s of fresh) { const k = sys(s); (bySys[k] ||= { L: 0, S: 0 })[s.dir === 1 ? 'L' : 'S']++; }
  // Son 1 saatteki sonuçlar
  const ev = { tp1: [], tp2: [], tp3: [], stop: [], basabas: [], sure: [], donus: [] };
  // Olay hem bu saatte fark edilmiş hem de mumu son 1 saatte (+1 mum) olmalı: gecikmeli takip birikmesi rapora yığılmasın
  for (const s of signals) for (const e of st(s)?.events || []) if (now - (e.at ?? e.t) < H && now - e.t < H + (TF5[s.tf] || 0) && ev[e.type]) ev[e.type].push(s);
  const names = (a) => { const u = [...new Set(a.map((s) => `#${s.symbol.replace('USDT', '')} ${TFL[s.tf]}`))]; return u.length ? ' · ' + u.slice(0, 6).join(', ') + (u.length > 6 ? ` +${u.length - 6}` : '') : ''; };
  // Açık sinyaller: şu an kârda / zararda
  const open = signals.filter((s) => st(s) && !st(s).closed && st(s).lastPrice != null);
  const pnl = open.map((s) => ({ s, r: resultR(s, st(s)) }));
  const up = pnl.filter((x) => x.r > 0).length;
  const openR = pnl.length ? pnl.reduce((a, x) => a + x.r, 0) / pnl.length : 0;
  // Bugün (00:00'dan beri)
  const midnight = now - ((hourTR * 60 + new Date(now).getUTCMinutes()) * 60e3);
  const today = signals.filter((s) => s.sentAt >= midnight);
  const settled = today.filter((s) => st(s)?.closed || st(s)?.hit >= 1);
  const tRate = settled.length ? (100 * settled.filter((s) => st(s)?.hit >= 1).length) / settled.length : null;
  const tR = today.length ? today.reduce((a, s) => a + resultR(s, st(s)), 0) / today.length : 0;
  const sg = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}R`;
  const lines = [
    `🛡️ <b>KOMUTAN SAATLİK RAPOR</b> · ${hh(now - H)}–${hh(now)}`,
    '',
    `📨 <b>Son 1 saat: ${fresh.length} yeni sinyal</b>`,
    ...(Object.entries(bySys).map(([k, v]) => `${k}: 🟢 ${v.L} LONG · 🔴 ${v.S} SHORT`)),
    '',
    '📊 <b>Son 1 saatteki sonuçlar</b>',
    `🏆 TP3: ${ev.tp3.length}${names(ev.tp3)}`,
    `🎯 TP2: ${ev.tp2.length}${names(ev.tp2)}`,
    `✅ TP1: ${ev.tp1.length}${names(ev.tp1)}`,
    `🛑 Stop: ${ev.stop.length}${names(ev.stop)}`,
    ...(ev.basabas.length ? [`⚖️ Girişten kapanan: ${ev.basabas.length}${names(ev.basabas)}`] : []),
    ...(ev.sure.length ? [`⌛ Süresi dolan: ${ev.sure.length}`] : []),
    '',
    `⏳ <b>Açık sinyal: ${open.length}</b> · kârda ${up} · zararda ${open.length - up} · ort ${sg(openR)}`,
    `📅 Bugün: ${today.length} sinyal · TP1'e ulaşma ${tRate == null ? '-' : '%' + tRate.toFixed(0)} · ort ${sg(tR)}`,
    (() => { const m = (track.missed || []).filter((x) => now - x.at < H); return m.length ? `⚠️ Gelmeyen sinyal: ${m.length} (komutan ayrıca bildirdi)` : '✅ Gelmeyen sinyal yok (grafikle karşılaştırıldı)'; })(),
    health.issues.length ? `⚠️ Sistem: ${health.issues.join(' · ')}` : '✅ Sistem sorunsuz',
  ];
  await send(lines.join('\n'));
  track.lastHourly = key;
}

// ---------- 4) GÜNLÜK RAPOR ----------
async function dailyReport(signals, track, health, force) {
  const today = new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, dateStyle: 'short' }).format(new Date(now));
  const hourTR = Number(new Intl.DateTimeFormat('en-GB', { timeZone: config.timezone, hour: '2-digit', hour12: false }).format(new Date(now)));
  if (!force && (hourTR !== 0 || track.lastReport === today)) return;
  const day = signals.filter((s) => now - s.sentAt < 86400e3);
  const st = (s) => track.signals?.[s.id];
  const count = (f) => day.filter(f).length;
  const tp3 = count((s) => st(s)?.hit >= 3);
  const tp2 = count((s) => st(s)?.hit === 2);
  const tp1 = count((s) => st(s)?.hit === 1);
  const stops = count((s) => st(s)?.result === 'stop');
  const openN = count((s) => !st(s)?.closed);
  const expired = count((s) => st(s)?.result === 'sure' && !st(s)?.hit);
  const anyTp = count((s) => st(s)?.hit >= 1);
  const closedOrHit = count((s) => st(s)?.closed || st(s)?.hit >= 1);
  const Rs = day.map((s) => ({ s, r: resultR(s, st(s)) }));
  const avgR = Rs.length ? Rs.reduce((a, x) => a + x.r, 0) / Rs.length : 0;
  const best = [...Rs].sort((a, b) => b.r - a.r)[0];
  const worst = [...Rs].sort((a, b) => a.r - b.r)[0];
  const byCh = {};
  for (const s of day) {
    const k = ['BTCUSDT', 'ETHUSDT'].includes(s.symbol) ? 'BTC-ETH' : GROUP_LABEL[s.group] || s.group;
    byCh[k] = (byCh[k] || 0) + 1;
  }
  const byTf = {};
  for (const { s, r } of Rs) {
    // 2. sistem (SSL Hybrid) ayrı satırda: iki sistem canlıda karşılaştırılsın
    const k = (s.kind === 'signal' ? TFL[s.tf] : s.kind === 'pump' ? 'Pump' : 'Dump') + (s.src === 'ssl' ? ' · SSL' : s.src === 'tf' ? ' · TrendFlex' : s.src === 'ax' ? ' · Apex' : s.src === 'bx' ? ' · B-Xtrender' : s.src === 'av' ? ' · Avcı' : '');
    (byTf[k] ||= { n: 0, win: 0, R: 0 }).n++;
    if (st(s)?.hit >= 1 || (s.exit === 'flip' && r > 0)) byTf[k].win++;
    byTf[k].R += r;
  }
  const lines = [
    `🛡️ <b>KOMUTAN GÜNLÜK RAPORU</b> · ${today}`,
    '',
    '⚙️ <b>Sistem</b>',
    ...Object.values(health.info),
    health.issues.length ? `⚠️ Sorunlar: ${health.issues.join(' · ')}` : '✅ Sorun yok',
    '',
    `📨 <b>Son 24 saat: ${day.length} sinyal</b>`,
    Object.entries(byCh).map(([k, n]) => `${k} ${n}`).join(' · ') || '-',
    '',
    '📊 <b>Sonuçlar</b>',
    `🏆 TP3: ${tp3} · 🎯 TP2: ${tp2} · ✅ TP1: ${tp1}`,
    `🔄 Supertrend dönüşüyle kapanan: ${count((s) => st(s)?.result === 'donus')} (kârlı ${count((s) => st(s)?.result === 'donus' && st(s).pct > 0)})`,
    `🛑 Stop: ${stops} · ⌛ Süresi dolan: ${expired} · ⏳ Hâlâ açık: ${openN}`,
    `✅ TP1'e ulaşma: ${closedOrHit ? `%${((anyTp / closedOrHit) * 100).toFixed(0)}` : '-'} (sonuçlanan ${closedOrHit} sinyalde)`,
    `⚖️ Sinyal başına ortalama: ${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R`,
  ];
  if (Object.keys(byTf).length) {
    lines.push('', '🕒 <b>Türe göre</b>');
    for (const [k, v] of Object.entries(byTf)) lines.push(`${k}: ${v.n} sinyal · TP1 %${((v.win / v.n) * 100).toFixed(0)} · ort ${(v.R / v.n >= 0 ? '+' : '')}${(v.R / v.n).toFixed(2)}R`);
  }
  if (best && worst && Rs.length > 1) {
    lines.push('', `🥇 En iyi: #${best.s.symbol} ${TFL[best.s.tf]} ${best.r >= 0 ? '+' : ''}${best.r.toFixed(2)}R`, `🥉 En kötü: #${worst.s.symbol} ${TFL[worst.s.tf]} ${worst.r.toFixed(2)}R`);
  }
  lines.push('', '<i>R = stop mesafesi birimi. TP1/TP2/TP3 1/3 parça, TP1 sonrası stop girişte varsayılır.</i>');
  await send(lines.join('\n'));
  track.lastReport = today;
}

async function main() {
  const track = loadJson('tracking.json', {});
  const health = await healthCheck(track);
  const signals = await trackSignals(track);
  await missedCheck(signals, track).catch((e) => console.log('kaçan kontrol hatası', e.message));
  // Tek seferlik teslim kanıtı (kullanıcı 03.12: "BTC-ETH 03:00 sinyali kanalda yok"): 2 Aralık 03:00'te
  // BTC-ETH kanalına gönderildiği kayıtlı ETH 4sa (no 42) ve BTC 4sa (no 43) mesajları kanalda duruyor mu?
  // forwardMessage ana sohbete iletir: mesaj kanalda yoksa Telegram "message to forward not found" der.
  if (!track.teslimKanit && config.telegramToken && !config.dryRun) {
    const out = [];
    for (const id of [42, 43]) {
      const r = await fetch(`https://api.telegram.org/bot${config.telegramToken}/forwardMessage`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: config.telegramChatId, from_chat_id: config.channels.BTCETH, message_id: id }) }).then((x) => x.json()).catch((e) => ({ ok: false, description: e.message }));
      out.push({ id, ok: r.ok, err: r.description || null, date: r.result?.forward_origin?.date || r.result?.forward_date || null });
    }
    track.teslimKanit = { at: now, out };
    await send(`🔎 <b>Teslim kontrolü</b> · BTC-ETH kanalı, 2 Aralık 03:00\n${out.map((o) => `Mesaj ${o.id} (${o.id === 42 ? 'ETH 4sa SHORT' : 'BTC 4sa SHORT'}): ${o.ok ? '✅ kanalda var (yukarıya iletildi)' : '❌ kanalda yok · ' + o.err}`).join('\n')}`);
  }
  await dailyReport(signals, track, health, process.argv.includes('--rapor') || process.env.GITHUB_EVENT_NAME === 'workflow_dispatch');
  await hourlyReport(signals, track, health, process.argv.includes('--saatlik'));
  if (!config.dryRun) saveJson('tracking.json', track);
  console.log(`Komutan: ${health.issues.length} sorun · ${signals.length} kayıtlı sinyal takip edildi`);
  console.log(Object.values(health.info).join('\n'));
}

main().catch((e) => { console.error(e); process.exit(1); });
