// Gönderilemeyen sinyal sırası (XMR 02.12 13:15: Telegram hız sınırı yüzünden atlanan sinyal 15 dk sonraki taramayı beklemişti).
// Gönderim hata verirse mesaj state/pending.json'a yazılır; fast.js her dakika başında sırayı tekrar dener.
// Sinyal mumu kapandıktan 12 dk sonra hâlâ gidemeyen mesaj bayat sayılıp bırakılır.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { send } from './telegram.js';
import { recordSignal, loadState, saveState } from './symbols.js';
import { config } from './config.js';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'state', 'pending.json');
const MAX_AGE = 12 * 60e3;
const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
const save = (q) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(q)); };

// recordSignal için gereken alanlar (sinyal nesnesinin tamamı yerine)
const slim = (s) => ({
  symbol: s.symbol, group: s.group, tf: s.tf, pump: s.pump ? { kind: s.pump.kind } : null, dir: s.dir, entry: s.entry, sl: s.sl,
  tps: s.tps, stopPct: s.stopPct, score: s.score, reversal: s.reversal, live: s.live, triggerBarTime: s.triggerBarTime,
  dotSig: s.dotSig, stMain: s.stMain, src: s.src, exit: s.exit, trade: s.trade ? { total: s.trade.total } : null,
});

/**
 * Sinyali gönder; başarılıysa kaydet ve state.sent[key]=val. Başarısızsa sıraya koy (aynı anahtar ikinci kez girmez).
 * Dönen: true gönderildi · false sıraya kondu
 */
export async function sendSignal(s, ch, msg, buttons, state, key, val) {
  try {
    const mid = await send(msg, ch, null, buttons);
    recordSignal(s, ch, mid);
    state.sent[key] = val;
    return true;
  } catch (e) {
    if (config.dryRun) throw e;
    const q = load();
    if (!q.some((x) => x.key === key && x.val === val)) q.push({ ch, msg, buttons, key, val, rec: slim(s), t: Date.now() });
    save(q);
    console.log(`⏳ ${s.symbol} gönderilemedi (${e.message.slice(0, 80)}) → sıraya kondu, her dakika tekrar denenecek`);
    return false;
  }
}

// Sıradaki mesajları gönder (fast.js her dakika çağırır)
export async function flushPending() {
  const q = load();
  if (!q.length) return 0;
  const state = loadState();
  state.sent ||= {};
  const left = [];
  let n = 0;
  for (const x of q) {
    if (Date.now() - x.t > MAX_AGE) { console.log(`⌛ ${x.rec.symbol} sıradan düştü (bayat)`); continue; }
    // Bu arada başka tarama aynı sinyali göndermişse tekrar gönderme
    if (state.sent[x.key] && state.sent[x.key] >= x.val) continue;
    try {
      const mid = await send(x.msg, x.ch, null, x.buttons);
      recordSignal(x.rec, x.ch, mid);
      state.sent[x.key] = x.val;
      n++;
      console.log(`✅ ${x.rec.symbol} sıradan gönderildi (${Math.round((Date.now() - x.t) / 1000)} sn gecikmeyle)`);
    } catch (e) {
      left.push(x);
      console.log(`⏳ ${x.rec.symbol} hâlâ gönderilemedi: ${e.message.slice(0, 80)}`);
    }
  }
  save(left);
  if (n) saveState(state);
  return n;
}
