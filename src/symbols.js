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

export function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return { sent: {}, alerts: {} }; }
}
export function saveState(st) {
  const cutoff = Date.now() - 3 * 86400e3;
  for (const [k, t] of Object.entries(st.sent)) if (t < cutoff) delete st.sent[k];
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(st, null, 2) + '\n');
}
