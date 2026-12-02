// Göstergelerin ORİJİNAL kullanımı: Buy etiketinde gir, ters etikette çık (her zaman pozisyonda, stop/TP yok).
// Supertrend (10,3) dönüşten dönüşe · WaveTrend yeşil yuvarlaktan kırmızıya · SSL Hybrid Buy'dan Sell'e.
// Giriş/çıkış sinyal mumunun kapanışı, komisyon %0.1 gidiş-dönüş. İsteğe bağlı: girişte işlem skoru ≥ X olanlar.
// Kullanım: node tools/orijinal-test.mjs 1h
import fs from 'node:fs';
import { UPPER_TF, TF_MS } from '../src/config.js';
import * as B from '../src/binance.js';
import { compute, momentumStatus, wtDot, votes, trendOf } from '../src/analyze.js';
import { featuresOf, SKOR_AGIRLIK } from '../src/skor.js';
import { ssl } from '../src/ssl.js';

const tf = process.argv[2] || '1h'; const MS = { ...TF_MS, '1d': 86400e3 };
const syms = []; for (const line of fs.readFileSync(new URL('../symbols.txt', import.meta.url), 'utf8').split(/\r?\n/)) { const l = line.replace(/#.*/, '').trim(); if (l && !l.startsWith('[')) syms.push(...l.split(/\s+/)); }
const upperIdx = (u, closeT, ums) => { let lo = 0, hi = u.k.t.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (u.k.t[m] + ums <= closeT) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const load = async (s, t) => { const k = await B.klines(s, t, 1500); return k.c.length > 60 ? compute(k) : null; };
const btc = await load('BTCUSDT', tf);
const trades = [];
await B.pool(syms, 3, async (s) => {
  try {
    const k = await B.klines(s, tf, 1500); if (k.c.length < 400) return;
    const ind = compute(k); const S = ssl(k);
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
    const sig = {
      st: (i) => (ind.st.dir[i] && ind.st.dir[i - 1] === -ind.st.dir[i] ? ind.st.dir[i] : 0),
      wt: (i) => { const d = wtDot(ind, i); return d.dir && d.barsAgo === 0 ? d.dir : 0; },
      ssl: (i) => S.signal[i],
    };
    for (const [mode, f] of Object.entries(sig)) {
      let pos = 0, at = 0, entry = 0, sc = 0;
      for (let i = 220; i < k.c.length; i++) {
        const d = f(i); if (!d || d === pos) continue;
        if (pos) trades.push({ mode, t: k.t[at], sym: s, dir: pos, score: sc, bars: i - at, pct: pos * (k.c[i] - entry) / entry * 100 - 0.1 });
        pos = d; at = i; entry = k.c[i]; sc = scoreAt(i, d);
      }
    }
  } catch (e) { console.log(s, e.message); }
});
const t0 = Math.min(...trades.map((x) => x.t)), days = (Math.max(...trades.map((x) => x.t)) - t0) / 86400e3;
const st = (r) => { if (!r.length) return 'n=0'; const w = r.filter((x) => x.pct > 0); const gw = w.reduce((t, x) => t + x.pct, 0), gl = -r.filter((x) => x.pct <= 0).reduce((t, x) => t + x.pct, 0);
  const s2 = [...r].sort((a, b) => a.t - b.t); const m = s2.length >> 1; const av = (x) => (x.reduce((t, y) => t + y.pct, 0) / x.length).toFixed(2);
  return `n=${String(r.length).padStart(5)} işlem başı %${av(r).padStart(5)} kaz=%${(100 * w.length / r.length).toFixed(0)} PF=${(gw / gl).toFixed(2)} süre ${(r.reduce((t, x) => t + x.bars, 0) / r.length).toFixed(0)} mum (eski %${av(s2.slice(0, m))} / yeni %${av(s2.slice(m))}) günde ${(r.length / days).toFixed(1)}`; };
console.log(`== ${tf} · ${days.toFixed(0)} gün · ${syms.length} sembol · giriş→ters sinyalde çıkış`);
for (const mode of ['wt', 'st', 'ssl']) {
  const R = trades.filter((x) => x.mode === mode);
  console.log(`  ${{ wt: 'WaveTrend ', st: 'Supertrend', ssl: 'SSL Hybrid' }[mode]} hepsi   ${st(R)}`);
  for (const m of [50, 80]) console.log(`             skor≥${m} ${st(R.filter((x) => x.score >= m))}`);
}
