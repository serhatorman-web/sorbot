import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const statePath = path.join(root, 'state', 'sent.json');

// symbols.txt → Map(sembol → grup)
export function loadSymbols() {
  const txt = fs.readFileSync(path.join(root, 'symbols.txt'), 'utf8');
  const out = new Map();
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

// Genel JSON dosyası okuma/yazma (state/ altında)
export function loadJson(name, def) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'state', name), 'utf8')); } catch { return def; }
}
export function saveJson(name, data) {
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', name), JSON.stringify(data, null, 1) + '\n');
}

// Gönderilen her sinyali kaydet (komutan TP/SL takibi ve günlük rapor için). Son 10 gün tutulur.
export function recordSignal(sig, chatId, messageId) {
  if (config.dryRun) return;
  const db = loadJson('signals.json', { signals: [] });
  const cutoff = Date.now() - 10 * 86400e3;
  // Supertrend sinyalleri ters dönüşe kadar açık kalır (4sa ort. ~8 gün) → 30 gün saklanır
  db.signals = db.signals.filter((x) => x.sentAt > (x.exit === 'flip' ? Date.now() - 30 * 86400e3 : cutoff));
  const kind = sig.pump ? sig.pump.kind : 'signal';
  db.signals.push({
    id: `${sig.symbol}|${sig.pump ? '5m' : sig.tf}|${sig.dir}${sig.src ? '|' + sig.src : ''}|${Date.now()}`, src: sig.src,
    symbol: sig.symbol, group: sig.group, tf: sig.pump ? '5m' : sig.tf, kind, dir: sig.dir,
    entry: sig.entry, sl: sig.sl, tps: sig.tps, stopPct: sig.stopPct, score: sig.score,
    reversal: !!sig.reversal, sentAt: Date.now(), chatId, messageId,
    // Mum içi erken uyarı mı, tetik mumu hangisi (kapanış kontrolü için, closecheck.js)
    live: !!sig.live, trigT: sig.pump ? undefined : sig.triggerBarTime, dot: !!sig.dotSig, trade: sig.trade?.total, exit: sig.exit,
  });
  saveJson('signals.json', db);
}

export function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return { sent: {}, alerts: {} }; }
}
export function saveState(st) {
  const cutoff = Date.now() - 3 * 86400e3;
  for (const [k, t] of Object.entries(st.sent)) if (t < cutoff) delete st.sent[k];
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(st, null, 2) + '\n');
}
