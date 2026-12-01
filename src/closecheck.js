// ⏱️ KAPANIŞ KONTROLÜ: mum içi erken uyarı olarak giden 4/4 sinyallerin mumu kapanınca onay hâlâ geçerli mi?
// Her 15dk tam taramanın sonunda çalışır (index.js). Sonucu sinyalin altına cevap olarak yazar:
//   ✅ "Mum kapandı, 4/4 onay korundu"  ·  ⚠️ "Mum kapandı, onay 3/4'e düştü (RSI kapanışta onay vermedi)"
// Böylece kullanıcı grafikte o mumda neden 4/4 göremediğini hemen anlar (ör. DELL 01.12 17:57).
import { config, TF_MS, TF_LABEL } from './config.js';
import * as B from './binance.js';
import { compute, confluenceAt, wtDot, CORE } from './analyze.js';
import { send } from './telegram.js';
import { loadJson, saveJson } from './symbols.js';

const hhmm = (t) => new Intl.DateTimeFormat('tr-TR', { timeZone: config.timezone, timeStyle: 'short' }).format(new Date(t));

// Sadece live/trigT bilgisiyle kaydedilen (bu özellikten sonraki) erken uyarılar; eski kayıtlara toplu cevap yazılmaz
const liveInfo = (s) => (s.live && s.trigT ? s.trigT : null);

export async function closeCheck(now = Date.now()) {
  const db = loadJson('signals.json', { signals: [] });
  const todo = db.signals.filter((s) => s.kind === 'signal' && !s.closeCheck && TF_MS[s.tf] && liveInfo(s) != null
    && liveInfo(s) + TF_MS[s.tf] <= now);
  if (!todo.length) return 0;
  let n = 0;
  for (const s of todo) {
    const trigT = liveInfo(s);
    const closeT = trigT + TF_MS[s.tf];
    if (now - closeT > 2 * 3600e3) { s.closeCheck = 'atlandi'; continue; } // çok eski, mesaj atma
    try {
      const k = await B.klines(s.symbol, s.tf, config.klineLimit);
      const idx = k.t.indexOf(trigT);
      if (idx < 0) continue; // mum henüz gelmedi, sonraki taramada tekrar dene
      const ind = compute(k);
      const st = confluenceAt(ind, idx, s.dir, 0, true);
      const dot = wtDot(ind, idx);
      const core = CORE.filter((x) => st.names.includes(x));
      const weak = dot.dir === s.dir && config.wtMinGap > 0 && dot.gap < config.wtMinGap;
      const head = `#${s.symbol} ${TF_LABEL[s.tf] || s.tf} ${s.dir === 1 ? 'LONG' : 'SHORT'}`;
      const missing = CORE.filter((x) => !core.includes(x));
      const bar = hhmm(trigT);
      let text; let result;
      if (s.dot) {
        // Yuvarlak sinyali: kapanışta yuvarlak o mumda duruyor mu?
        const keep = dot.dir === s.dir && dot.barsAgo === 0;
        result = keep ? 'korundu' : 'bozuldu';
        text = `⚠️ <b>Mum kapandı, ${s.dir === 1 ? 'yeşil' : 'kırmızı'} yuvarlak kayboldu</b> · ${head}\n`
          + `👀 WT1 kapanışta WT2'yi geri kesti, grafikte ${bar} mumunda yuvarlak görünmez. Sinyal mum içinde oluşmuştu, kapanışta bozuldu.`;
      } else if (core.length === 4 && !weak) {
        result = 'korundu';
        text = `✅ <b>Mum kapandı, 4/4 onay korundu</b> · ${head}\n📈 Grafikte ${bar} mumunda da 4/4 görünür`;
      } else if (core.length === 4) {
        result = 'zayif';
        text = `⚠️ <b>Mum kapandı, 4/4 duruyor ama WaveTrend kesişimi zayıfladı</b> · ${head}\n`
          + `〰️ ${bar} mumunda WT1 ile WT2 neredeyse üst üste (açıklık ${dot.gap.toFixed(1)}), yuvarlak grafikte çok zayıf görünür`;
      } else {
        result = 'bozuldu';
        text = `⚠️ <b>Mum kapandı, onay ${core.length}/4'e düştü</b> · ${head}\n`
          + `⏳ Kapanışta onay vermeyen: ${missing.join(', ')}\n`
          + `👀 Grafikte ${bar} mumunda 4/4 görmezsin. Sinyal mum içinde oluşmuştu, kapanışta bozuldu.`;
      }
      // ✅ korundu mesajı gönderilmez (kullanıcı: çok kalabalık); sadece ⚠️ bozulan/zayıflayanlar yazılır
      if (result === 'korundu') { s.closeCheck = result; continue; }
      if (!config.dryRun) await send(`⏱️ ${text}`, s.chatId || config.telegramChatId, s.messageId || null);
      else console.log(`[kapanış] ${text.replace(/<[^>]+>/g, '')}`);
      s.closeCheck = result;
      n++;
    } catch (e) {
      console.log(`kapanış kontrolü ${s.symbol}: ${e.message}`);
    }
  }
  if (!config.dryRun) saveJson('signals.json', db);
  return n;
}
