// SSL Hybrid AL/SAT + kullanıcının onay göstergeleri (02.12): DynaRange, QQE MOD, WaveTrend, Supertrend, MACD, EMA50, EMA200.
// Her SSL etiketinde 7 göstergenin kaçı aynı yönde → sonuçlar onay sayısına göre.
// İki çıkış: (A) ters SSL etiketinde çık, komisyon %0.1 · (B) botun işlem planı (son 10 mum stop, TP1/2/3 = 1/2/3R,
// TP1'de stop girişe, her TP'de 1/3 kapat, 96 mumda kapanış; aynı mumda stop+TP → önce stop sayılır).
// "bekle" girişi: SSL etiketinden sonra en fazla 3 mum içinde onay ≥6/7 olursa o mumun kapanışında gir.
// Kullanım: node tools/ssl-onay-test.mjs 1h
import fs from 'node:fs';
import { UPPER_TF, TF_MS, config } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, momentumStatus, wtDot, votes, trendOf } from '../src/analyze.js';
import { featuresOf, SKOR_AGIRLIK } from '../src/skor.js';

const tf = process.argv[2] || '1h'; const MS = { ...TF_MS, '1d': 86400e3 };
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
const upperIdx = (u, closeT, ums) => { let lo = 0, hi = u.k.t.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (u.k.t[m] + ums <= closeT) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const load = async (s, t) => { const k = await B.klines(s, t, 1500); return k.c.length > 60 ? compute(k) : null; };
const sg = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
export const ONAY = {
  DynaRange: (ind, i) => sg(ind.dyna[i]),
  'QQE MOD': (ind, i) => ind.qqe.bar[i],
  WaveTrend: (ind, i) => sg(ind.wt.wt1[i] - ind.wt.wt2[i]),
  Supertrend: (ind, i) => ind.st.dir[i],
  MACD: (ind, i) => sg(ind.macd.line[i] - ind.macd.signal[i]),
  EMA50: (ind, i) => sg(ind.k.c[i] - ind.ema50[i]),
  EMA200: (ind, i) => sg(ind.k.c[i] - ind.ema200[i]),
};
const onayN = (ind, i, dir) => Object.values(ONAY).filter((f) => f(ind, i) === dir).length;

const btc = await load('BTCUSDT', tf);
const trades = [];
await B.pool(syms, 3, async (s) => {
  try {
    const k = await B.klines(s, tf, 1500); if (k.c.length < 400) return;
    const ind = compute(k); const S = ind.ssl;
    const ups = {}; for (const u of UPPER_TF[tf]) ups[u] = await load(s, u);
    const scoreAt = (i, dir) => {
      const closeT = k.t[i] + MS[tf]; const bi = upperIdx(btc, closeT, MS[tf]); const btcTrend = bi > 210 ? trendOf(btc, bi) : 0;
      const f = {}; for (const v of votes(ind, i, btcTrend, 'BTC')) f[v.name] = v.vote * dir;
      UPPER_TF[tf].forEach((u, n) => { const U = ups[u]; const j = U ? upperIdx(U, closeT, MS[u]) : -1; f[`Üst${n + 1} trend (${u})`] = j > 60 ? trendOf(U, j) * dir : 0; });
      f['Kendi trendi'] = trendOf(ind, i) * dir;
      const d = wtDot(ind, i); const ms = momentumStatus(ind, i, dir); const taker = k.v[i] > 0 ? k.tbv[i] / k.v[i] : 0.5;
      const x = featuresOf({ f, core: ms?.core.length ?? 0, gap: d.dir === dir ? d.gap : 0, vol: ind.volSma[i] > 0 ? k.v[i] / ind.volSma[i] : 1, takerD: dir === 1 ? taker : 1 - taker });
      return Math.round(Object.entries(SKOR_AGIRLIK).reduce((t, [kk, m]) => t + (m * (x[kk] + 1)) / 2, 0));
    };
    // (B) botun işlem planı, R cinsinden
    const plan = (i, dir) => {
      const a = ind.atr[i]; const entry = k.c[i];
      const sw = dir === 1 ? Math.min(...k.l.slice(i - 9, i + 1)) - 0.2 * a : Math.max(...k.h.slice(i - 9, i + 1)) + 0.2 * a;
      const dist = Math.min(Math.max(Math.abs(entry - sw), config.slAtrMin * a), config.slAtrMax * a);
      if ((dist / entry) * 100 > config.maxStopPct) return null;
      let sl = entry - dir * dist; let left = 3; let R = 0; let hit = 0;
      for (let j = i + 1; j < Math.min(k.c.length, i + 97); j++) {
        if ((dir === 1 ? k.l[j] <= sl : k.h[j] >= sl)) { R += (left / 3) * ((sl - entry) * dir / dist); return { R, hit }; }
        while (hit < 3 && (dir === 1 ? k.h[j] >= entry + dir * dist * (hit + 1) : k.l[j] <= entry + dir * dist * (hit + 1))) { hit++; left--; R += (hit) / 3; if (hit === 1) sl = entry; }
        if (!left) return { R, hit };
        if (j === Math.min(k.c.length, i + 97) - 1) { R += (left / 3) * ((k.c[j] - entry) * dir / dist); return { R, hit, open: j === k.c.length - 1 }; }
      }
      return null;
    };
    let pos = 0, at = 0, entry = 0, meta = null;
    const sigs = []; for (let i = 220; i < k.c.length; i++) if (S.signal[i]) sigs.push(i);
    for (let n = 0; n < sigs.length; n++) {
      const i = sigs[n]; const d = S.signal[i]; const next = sigs[n + 1] ?? k.c.length;
      if (d === pos) continue;
      if (pos) trades.push({ ...meta, bars: i - at, pct: pos * (k.c[i] - entry) / entry * 100 - 0.1 });
      pos = d; at = i; entry = k.c[i];
      const p = plan(i, d);
      meta = { t: k.t[i], sym: s, dir: d, on: onayN(ind, i, d), bl: S.baseline[i] * d, sc3: (S.baseline[i] === d) + (S.ssl1[i] === d) + (S.ssl2[i] === d), score: scoreAt(i, d), R: p?.R, hit: p?.hit };
      // "bekle" girişi: sonraki ters etikete kadar ve en fazla 3 mum içinde ≥6/7 onay
      let w = null; for (let j = i; j <= Math.min(i + 3, next - 1); j++) if (onayN(ind, j, d) >= 6) { w = j; break; }
      if (w != null) { const pw = plan(w, d); const exitI = Math.min(next, k.c.length - 1); meta.wait = { pct: d * (k.c[exitI] - k.c[w]) / k.c[w] * 100 - 0.1, R: pw?.R, hit: pw?.hit, score: scoreAt(w, d), late: w - i }; }
    }
  } catch (e) { console.log(s, e.message); }
});
const t0 = Math.min(...trades.map((x) => x.t)), days = (Math.max(...trades.map((x) => x.t)) - t0) / 86400e3;
const av = (a) => (a.length ? a.reduce((t, y) => t + y, 0) / a.length : NaN);
const row = (label, r, get = (x) => x) => {
  if (r.length < 20) return `  ${label.padEnd(22)} n=${r.length}`;
  const p = r.map((x) => get(x).pct); const Rr = r.map((x) => get(x).R).filter(Number.isFinite);
  const gw = p.filter((x) => x > 0).reduce((t, x) => t + x, 0), gl = -p.filter((x) => x <= 0).reduce((t, x) => t + x, 0);
  const s2 = [...r].sort((a, b) => a.t - b.t); const m = s2.length >> 1; const half = (h) => av(h.map((x) => get(x).pct)).toFixed(2);
  const tp1 = r.filter((x) => Number.isFinite(get(x).R)).filter((x) => get(x).hit >= 1).length / Math.max(1, Rr.length);
  return `  ${label.padEnd(22)} n=${String(r.length).padStart(5)} günde ${(r.length / days).toFixed(1).padStart(5)} | ters etikette çık: %${av(p).toFixed(2).padStart(5)} PF ${(gw / gl).toFixed(2)} (eski %${half(s2.slice(0, m))} / yeni %${half(s2.slice(m))}) | işlem planı: ${av(Rr).toFixed(2).padStart(5)}R TP1 %${(tp1 * 100).toFixed(0)}`;
};
const out = [`== SSL + 7 onay · ${tf} · ${days.toFixed(0)} gün · ${syms.length} sembol`];
out.push(row('hepsi', trades));
for (const [lab, f] of [['onay 0-3/7', (x) => x.on <= 3], ['onay 4/7', (x) => x.on === 4], ['onay 5/7', (x) => x.on === 5], ['onay 6/7', (x) => x.on === 6], ['onay 7/7', (x) => x.on === 7], ['onay ≥6/7', (x) => x.on >= 6]]) out.push(row(lab, trades.filter(f)));
out.push(row('skor≥50', trades.filter((x) => x.score >= 50)));
out.push(row('onay≥6 + skor≥50', trades.filter((x) => x.on >= 6 && x.score >= 50)));
out.push(row('onay 7 + skor≥50', trades.filter((x) => x.on === 7 && x.score >= 50)));
const W = trades.filter((x) => x.wait);
out.push(row('bekle ≥6/7 (3 mum)', W, (x) => x.wait));
out.push(row('bekle ≥6/7 + skor≥50', W.filter((x) => x.wait.score >= 50), (x) => x.wait));
console.log(out.join('\n'));
fs.appendFileSync(new URL('../../veri/ssl-baseline-sonuc.txt', import.meta.url), out.join('\n') + '\n');
// --- SSL baseline rengi (kullanıcı 02.12: "mavi çizgi içinde AL gelirse yükseliş başlar")
const o2 = [`== SSL baseline · ${tf}`];
for (const [lab, f] of [['baseline sinyal yönünde (AL→mavi)', (x) => x.bl === 1], ['baseline gri', (x) => x.bl === 0], ['baseline ters (AL→kırmızı)', (x) => x.bl === -1],
  ['SSL 3/3 (baseline+SSL1+SSL2)', (x) => x.sc3 === 3], ['SSL ≤2/3', (x) => x.sc3 <= 2],
  ['baseline yönünde + skor≥50', (x) => x.bl === 1 && x.score >= 50], ['baseline yönünde + skor<50', (x) => x.bl === 1 && x.score < 50], ['baseline ters + skor≥50', (x) => x.bl === -1 && x.score >= 50]]) o2.push(row(lab, trades.filter(f)));
console.log(o2.join('\n'));
fs.appendFileSync(new URL('../../veri/ssl-baseline-sonuc.txt', import.meta.url), o2.join('\n') + '\n');
