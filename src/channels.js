// Yeni Telegram kanallarını adından bulur: "SORBOT 1sa Sinyal" → H1H4, "SORBOT 4sa Sinyal" → H4, "SORBOT 15dk Sinyal" → M15.
// Bot bir kanala yönetici olarak eklenince (ya da kanala mesaj yazılınca) Telegram getUpdates'te o kanalın kimliğini verir.
// Bulunan kimlikler state/sent.json içine "channels" olarak kaydedilir (repo'ya yazılır), sonraki çalıştırmalar oradan okur.
import fs from 'node:fs';
import { config } from './config.js';
import { statePath } from './symbols.js';

// H1H4 = "SORBOT 1sa Sinyal" (eski adı 1sa-4sa) · H4: adında "4sa" geçen ama "1sa" geçmeyen kanal (kullanıcı 03.12 açtı)
// BE1/BE4: "SORBOT BTC-ETH 1sa" / "SORBOT BTC-ETH 4sa" (03.12). Diğerleri adında BTC geçen kanalı almaz.
const PATTERNS = { H1H4: /^(?!.*btc).*1\s*sa/i, M15: /^(?!.*btc).*15\s*dk/i, H4: /^(?!.*btc)(?!.*1\s*sa).*\b4\s*sa/i,
  BE1: /btc.*1\s*sa/i, BE4: /^(?!.*1\s*sa).*btc.*\b4\s*sa/i,
  HABER: /haber/i }; // "SORBOT Haber": son dakika · önemli haber mesajları (kullanıcı 05.12 gece)

function readState() { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return { sent: {}, alerts: {} }; } }

export async function ensureChannels({ save = true } = {}) {
  const st = readState();
  const saved = st.channels || {};
  for (const k of Object.keys(PATTERNS)) if (!config.channels[k] && saved[k]) config.channels[k] = saved[k];
  const missing = Object.keys(PATTERNS).filter((k) => !config.channels[k]);
  if (!missing.length || !config.telegramToken) return missing;
  // Çok sık sorma: en fazla 5 dk'da bir
  if (save && saved.checkedAt && Date.now() - saved.checkedAt < 5 * 60e3) return missing;
  try {
    const res = await fetch(`https://api.telegram.org/bot${config.telegramToken}/getUpdates?allowed_updates=${encodeURIComponent('["my_chat_member","channel_post","message"]')}`, { signal: AbortSignal.timeout(15000) });
    const j = await res.json();
    const chats = new Map();
    for (const u of j.result || []) {
      const c = u.my_chat_member?.chat || u.channel_post?.chat || u.message?.chat;
      if (c?.title) chats.set(String(c.id), c.title);
    }
    for (const k of missing) {
      const hit = [...chats.entries()].find(([, title]) => /sorbot/i.test(title) && PATTERNS[k].test(title));
      if (hit) { config.channels[k] = hit[0]; saved[k] = hit[0]; console.log(`📡 Kanal bulundu: ${hit[1]} → ${hit[0]}`); }
    }
  } catch (e) { console.log(`kanal arama hatası: ${e.message}`); }
  saved.checkedAt = Date.now();
  const now = readState(); // arada yazılmış olabilir: sadece channels alanını güncelle
  now.channels = saved;
  if (save && !config.dryRun) fs.writeFileSync(statePath, JSON.stringify(now, null, 2) + '\n');
  return Object.keys(PATTERNS).filter((k) => !config.channels[k]);
}
