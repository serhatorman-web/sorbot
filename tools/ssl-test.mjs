// SSL HYBRID ADVANCED'in WaveTrend yuvarlak sinyallerine katkısı (indikator-test.mjs ile aynı işlem yönetimi).
// Kullanım: node tools/ssl-test.mjs [tf=1h] [bars=1500]
import fs from 'node:fs';
import { config, UPPER_TF, TF_MS } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, momentumStatus, wtDot, votes, trendOf } from '../src/analyze.js';
import { featuresOf, SKOR_AGIRLIK } from '../src/skor.js';
import { ssl } from '../src/ssl.js';

const tf = process.argv[2] || '1h'; const bars = Number(process.argv[3] || 1500);
const HOLD = { '15m': 96, '1h': 72, '4h': 42 }[tf]; const MS = { ...TF_MS, '1d': 86400e3 };
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
function trade(k, ind, i, dir) {
  const a = ind.atr[i]; const entry = k.c[i];
  const swing = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
  const dist = Math.min(Math.max(Math.abs(entry - swing), config.slAtrMin * a), config.slAtrMax * a);
  let stop = entry - dir * dist, hit = 0, r = 0, done = false; const end = Math.min(k.c.length, i + 1 + HOLD);
  for (let j = i + 1; j < end && !done; j++) {
    if (dir === 1 ? k.l[j] <= stop : k.h[j] >= stop) { r += hit === 0 ? -1 : 0; done = true; break; }
    while (hit < 3) { const tp = entry + dir * dist * (hit + 1); if (dir === 1 ? k.h[j] >= tp : k.l[j] <= tp) { hit++; r += 1 / 3 * hit; stop = entry; } else break; }
    if (hit === 3) done = true;
  }
  if (!done) { const lc = k.c[end - 1]; r += ((lc - entry) * dir / dist) * (3 - hit) / 3; }
  return { r: r - 0.1 / ((dist / entry) * 100), win: hit > 0 };
}
const upperIdx = (u, closeT, ums) => { let lo = 0, hi = u.k.t.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (u.k.t[m] + ums <= closeT) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const load = async (s, t) => { const k = await B.klines(s, t, 1500); return k.c.length > 60 ? compute(k) : null; };
const btc = await load('BTCUSDT', tf);
const rows = []; const sslRows = []; const stRows = [];
await B.pool(syms, 3, async (s) => {
  try {
    const k = await B.klines(s, tf, bars); if (k.c.length < 400) return;
    const ind = compute(k); const S = ssl(k);
    const ups = {}; for (const u of UPPER_TF[tf]) ups[u] = await load(s, u);
    const tradeAt = (i, dir) => trade(k, ind, i, dir);
    const scoreAt = (i, dir, gap) => {
      const closeT = k.t[i] + MS[tf]; const bi = upperIdx(btc, closeT, MS[tf]); const btcTrend = bi > 210 ? trendOf(btc, bi) : 0;
      const f = {}; for (const v of votes(ind, i, btcTrend, 'BTC')) f[v.name] = v.vote * dir;
      UPPER_TF[tf].forEach((u, n) => { const U = ups[u]; const j = U ? upperIdx(U, closeT, MS[u]) : -1; f[`Üst${n + 1} trend (${u})`] = j > 60 ? trendOf(U, j) * dir : 0; });
      f['Kendi trendi'] = trendOf(ind, i) * dir;
      const ms = momentumStatus(ind, i, dir); const taker = k.v[i] > 0 ? k.tbv[i] / k.v[i] : 0.5;
      const x = featuresOf({ f, core: ms?.core.length ?? 0, gap, vol: ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 1, takerD: dir === 1 ? taker : 1 - taker });
      return Math.round(Object.entries(SKOR_AGIRLIK).reduce((t, [kk, m]) => t + (m * (x[kk] + 1)) / 2, 0));
    };
    // a) SSL Buy/Sell etiketlerinin kendisi sinyal olsa (aynı işlem skoruyla; WT açıklığı o mumdaki yuvarlağa göre)
    for (let i = 220; i < k.c.length - 2; i++) if (S.signal[i]) { const d = wtDot(ind, i); sslRows.push({ t: k.t[i], base: S.baseline[i] * S.signal[i], score: scoreAt(i, S.signal[i], d.dir === S.signal[i] ? d.gap : 0), ...tradeAt(i, S.signal[i]) }); }
    // c) Supertrend (10, 3) yön dönüşü sinyal olsa
    for (let i = 220; i < k.c.length - 2; i++) { const sd = ind.st.dir[i]; if (sd && ind.st.dir[i - 1] && sd !== ind.st.dir[i - 1]) { const d = wtDot(ind, i); stRows.push({ t: k.t[i], score: scoreAt(i, sd, d.dir === sd ? d.gap : 0), ...tradeAt(i, sd) }); } }
    // b) WaveTrend yuvarlaklarında SSL bileşenleri lehte/aleyhte + mevcut işlem skoru
    const last = { 1: -1e9, '-1': -1e9 };
    for (let i = 220; i < k.c.length - 2; i++) {
      const d = wtDot(ind, i); if (!d.dir || d.barsAgo !== 0 || i - last[d.dir] < 4) continue;
      last[d.dir] = i; const dir = d.dir; const closeT = k.t[i] + MS[tf];
      const bi = upperIdx(btc, closeT, MS[tf]); const btcTrend = bi > 210 ? trendOf(btc, bi) : 0;
      const f = {}; for (const v of votes(ind, i, btcTrend, 'BTC')) f[v.name] = v.vote * dir;
      UPPER_TF[tf].forEach((u, n) => { const U = ups[u]; const j = U ? upperIdx(U, closeT, MS[u]) : -1; f[`Üst${n + 1} trend (${u})`] = j > 60 ? trendOf(U, j) * dir : 0; });
      f['Kendi trendi'] = trendOf(ind, i) * dir;
      const ms = momentumStatus(ind, i, dir); const taker = k.v[i] > 0 ? k.tbv[i] / k.v[i] : 0.5;
      const x = featuresOf({ f, core: ms?.core.length ?? 0, gap: d.gap, vol: ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 1, takerD: dir === 1 ? taker : 1 - taker });
      const score = Math.round(Object.entries(SKOR_AGIRLIK).reduce((t, [kk, m]) => t + (m * (x[kk] + 1)) / 2, 0));
      const ls = S.lastSig[i];
      rows.push({ t: k.t[i], score, baseline: S.baseline[i] * dir, ssl1: S.ssl1[i] * dir, ssl2: S.ssl2[i] * dir, exit: S.exit[i] * dir,
        sigNear: ls.dir === dir && ls.ago <= 3 ? 1 : ls.dir === -dir && ls.ago <= 3 ? -1 : 0, ...tradeAt(i, dir) });
    }
  } catch (e) { console.log(s, e.message); }
});
fs.writeFileSync(new URL(`../../veri/ssl-veri-${tf}.json`, import.meta.url), JSON.stringify({ rows, sslRows, stRows }));
const st = (r) => r.length ? `n=${String(r.length).padStart(5)} R=${(r.reduce((t, x) => t + x.r, 0) / r.length).toFixed(3).padStart(6)} kaz=%${(100 * r.filter((x) => x.win).length / r.length).toFixed(0)}` : 'n=0';
const halves = (r) => { const s = [...r].sort((a, b) => a.t - b.t); const m = s.length >> 1; return [s.slice(0, m), s.slice(m)]; };
console.log(`\n=== ${tf} · ${rows.length} yuvarlak ===`);
for (const [name, sub] of [['tümü', rows], ['skor≥50 (gönderilenler)', rows.filter((r) => r.score >= 50)]]) {
  console.log(`-- ${name}: ${st(sub)}`);
  for (const key of ['baseline', 'ssl1', 'ssl2', 'exit', 'sigNear']) {
    const line = [1, 0, -1].map((v) => { const r = sub.filter((x) => x[key] === v); const [o, n] = halves(r); return `${v === 1 ? 'lehte ' : v === 0 ? 'nötr  ' : 'aleyhte'} ${st(r)} (eski ${o.length ? (o.reduce((t, x) => t + x.r, 0) / o.length).toFixed(2) : '-'} / yeni ${n.length ? (n.reduce((t, x) => t + x.r, 0) / n.length).toFixed(2) : '-'})`; });
    console.log(`   ${key.padEnd(8)} ${line.join(' | ')}`);
  }
}
for (const [nm, R] of [['WaveTrend yuvarlak', rows], ['SSL Buy/Sell     ', sslRows], ['Supertrend dönüşü ', stRows]]) {
  const days = (Math.max(...R.map((x) => x.t)) - Math.min(...R.map((x) => x.t))) / 86400e3;
  console.log(`-- ${nm}: ` + [0, 50, 65, 80].map((m) => { const r = R.filter((x) => x.score >= m); const [o, n] = halves(r); return `skor≥${m} ${st(r)} (eski ${(o.reduce((t, x) => t + x.r, 0) / o.length).toFixed(2)}/yeni ${(n.reduce((t, x) => t + x.r, 0) / n.length).toFixed(2)}, günde ${(r.length / days).toFixed(0)})`; }).join(' | '));
}
