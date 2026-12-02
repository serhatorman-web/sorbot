// Ana sinyal kaynağı testi: botun GERÇEK tarama hattı geçmişte mum mum yeniden oynatılır.
// Her mum kapanışında (o ana kadarki veriyle) evaluate → finalize → puan barajı → işlem skoru → bekleme (cooldown)
// uygulanır; sinyalin kendi giriş/stop/TP seviyeleriyle sonuç hesaplanır (TP1/2/3 üçte bir, TP1 sonrası stop girişe).
// Mod "wt": bugünkü sistem (WaveTrend yuvarlağı).
// Mod "st": botun mevcut Supertrend kurallarıyla (yuvarlak yönü + açıklık filtresi, üst trend filtresi, eski puan ≥65).
// Mod "stx": Supertrend WaveTrend'in YERİNE: yuvarlak filtreleri yok, yuvarlak gibi trend/puan barajından muaf, sadece işlem skoru ≥50.
// Vadeli verileri (fonlama, OI) geçmişte yok → finalize(s, null). Komisyon %0.1 düşülür.
// Kullanım: node tools/ana-sinyal-test.mjs 1h   → ../veri/ana-<tf>.json
import fs from 'node:fs';
import { config, TF_MS, TREND_TFS, GROUP_BENCHMARK, INVERSE_SYMBOLS } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, evaluate, finalize, wtDot, scoreOk } from '../src/analyze.js';
import { loadSymbols } from '../src/symbols.js';

const tf = process.argv[2] || '1h';
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf];
const groupOf = loadSymbols();
const raw = {};
const get = async (s) => { if (!raw[s]) { raw[s] = {}; for (const t of TREND_TFS) raw[s][t] = await B.klines(s, t, 1500); } return raw[s]; };

// "now" anında kapanmış mumlardan son 499'u (canlı taramadaki gibi)
const idxBefore = (k, t, now) => { let lo = 0, hi = k.t.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (k.t[m] + TF_MS[t] <= now) { a = m; lo = m + 1; } else hi = m - 1; } return a; };
function at(sym, now) {
  const inds = {};
  for (const t of TREND_TFS) {
    const k = raw[sym][t]; const e = idxBefore(k, t, now); if (e < 60) { if (t === tf) return null; inds[t] = null; continue; } // kısa geçmişli alt zaman dilimi (ör. 4sa testinde 15dk) gerekmez
    const cut = {}; const s0 = Math.max(0, e + 1 - config.klineLimit);
    for (const [f, v] of Object.entries(k)) cut[f] = Array.isArray(v) ? v.slice(s0, e + 1) : v;
    cut.livePrice = cut.c.at(-1);
    inds[t] = compute(cut);
  }
  return inds;
}
const benchCache = new Map();
const benchAt = (sym, now) => { const key = sym + now; if (!benchCache.has(key)) { if (benchCache.size > 400) benchCache.clear(); benchCache.set(key, at(sym, now)); } return benchCache.get(key); };

function outcome(s, k, i) {
  const dir = s.dir, entry = s.entry, dist = Math.abs(entry - s.sl);
  let stop = s.sl, hit = 0, r = 0, done = false; const end = Math.min(k.c.length, i + 1 + HOLD);
  for (let j = i + 1; j < end && !done; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
    while (hit < 3) { const tp = s.tps[hit]; if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += (Math.abs(tp - entry) / dist) / 3; stop = entry; } else break; }
    if (hit === 3) done = true;
  }
  if (!done) r += ((k.c[end - 1] - entry) * dir / dist) * (3 - hit) / 3;
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0, hit, open: !done };
}

const minOf = (s) => Math.min(config.minScore, s.fullConf ? 0 : Infinity, s.strongConf ? config.confMinScore : Infinity, s.supertrend ? config.stMinScore : Infinity);
config.signalSource = 'wt'; // bu araç eski (WaveTrend) tetik yolunu ve botun ST modunu kendisi seçer
const rows = [];
const WTG = config.wtMinGap, STRICT = config.strictTrend;
const syms = [...groupOf.keys()];
for (const b of Object.values(GROUP_BENCHMARK)) if (b) await get(b.symbol).catch(() => {});
await B.pool(syms, 3, async (sym) => { try { await get(sym); } catch { delete raw[sym]; } });
console.log(`${tf}: ${Object.keys(raw).length} sembol yüklendi`);

for (const sym of syms) {
  if (!raw[sym]) continue;
  const group = groupOf.get(sym); const b = GROUP_BENCHMARK[group];
  const k = raw[sym][tf]; if (k.c.length < 700) continue;
  const full = compute(k);
  const last = {};
  for (let i = 520; i < k.c.length - 2; i++) {
    const d = wtDot(full, i);
    const st = full.st.dir; const flip = st[i] && st[i - 1] === -st[i];
    const modes = []; if (d.dir && d.barsAgo === 0) modes.push('wt'); if (flip) modes.push('st', 'stx');
    if (!modes.length) continue;
    const now = k.t[i] + TF_MS[tf] + 4000;
    const inds = at(sym, now); if (!inds) continue;
    const bench = b ? (b.symbol === sym ? inds : benchAt(b.symbol, now)) : null;
    if (b && !bench) continue;
    for (const mode of modes) {
      config.dotOnly = mode === 'wt'; config.coreOnly = mode === 'wt';
      config.wtFilter = mode !== 'stx'; config.wtMinGap = mode === 'stx' ? 0 : WTG; config.strictTrend = mode === 'stx' ? false : STRICT;
      const s = evaluate(sym, tf, inds, bench, { group, benchName: b ? b.name : null, inverse: INVERSE_SYMBOLS.has(sym), isBench: !!b && b.symbol === sym, now });
      if (!s || s.triggerBarTime !== k.t[i] || (mode !== 'wt' && !s.supertrend)) continue;
      const key = `${mode}|${s.dir}`;
      if (last[key] && s.triggerBarTime - last[key] < config.cooldownBars * TF_MS[tf]) continue;
      finalize(s, null);
      const prod = (mode === 'stx' || s.score >= minOf(s)) && scoreOk(s);
      if (prod) last[key] = s.triggerBarTime; // bekleme sadece gönderilen sinyalden sonra başlar
      rows.push({ mode, t: k.t[i], sym, dir: s.dir, trade: s.trade.total, old: s.score, minOf: minOf(s), fullConf: !!s.fullConf, prod, stopPct: s.stopPct, ...outcome(s, k, i) });
    }
  }
}
config.dotOnly = true; config.coreOnly = true; config.wtFilter = true; config.wtMinGap = WTG; config.strictTrend = STRICT;
fs.writeFileSync(new URL(`../../veri/ana-${tf}.json`, import.meta.url), JSON.stringify(rows));
const st = (r) => r.length ? `n=${String(r.length).padStart(5)} R=${(r.reduce((t, x) => t + x.r, 0) / r.length).toFixed(3).padStart(6)} kaz=%${(100 * r.filter((x) => x.win).length / r.length).toFixed(0)}` : 'n=0';
const half = (r) => { const s = [...r].sort((a, b) => a.t - b.t); const m = s.length >> 1; const av = (x) => x.length ? (x.reduce((t, y) => t + y.r, 0) / x.length).toFixed(2) : '-'; return `eski ${av(s.slice(0, m))}/yeni ${av(s.slice(m))}`; };
const t0 = Math.min(...rows.map((x) => x.t)), t1 = Math.max(...rows.map((x) => x.t)); const days = (t1 - t0) / 86400e3;
for (const mode of ['wt', 'st', 'stx']) {
  const R = rows.filter((x) => x.mode === mode);
  console.log(`== ${tf} ${{ wt: 'WaveTrend (bugünkü)', st: 'Supertrend (botun ST kurallarıyla)', stx: 'Supertrend (WaveTrend yerine)' }[mode]} (${days.toFixed(0)} gün)`);
  console.log(`   bot filtreleriyle GÖNDERİLEN: ${st(R.filter((x) => x.prod))} (${half(R.filter((x) => x.prod))}) günde ${(R.filter((x) => x.prod).length / days).toFixed(1)}`);
  for (const m of [50, 65, 80]) { const r = R.filter((x) => x.prod && x.trade >= m); console.log(`   gönderilen + skor≥${m}: ${st(r)} (${half(r)}) günde ${(r.length / days).toFixed(1)}`); }
  console.log(`   tetik (filtresiz): ${st(R)}`);
}
