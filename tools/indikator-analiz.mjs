// indikator-test.mjs verisinden: her göstergenin lehte/aleyhte olduğu sinyallerin ortalama R ve kazanma oranı.
// İlk yarı (eski) ve ikinci yarı (yeni) ayrı gösterilir: etki iki dönemde de aynı yöndeyse gerçek kabul edilir.
import fs from 'node:fs';
const tfs = ['15m', '1h', '4h'];
const data = Object.fromEntries(tfs.map((t) => [t, JSON.parse(fs.readFileSync(new URL(`./ind-veri-${t}.json`, import.meta.url)))]));
const avg = (a) => (a.length ? a.reduce((t, x) => t + x.r, 0) / a.length : NaN);
const half = (rows) => { const s = [...rows].sort((a, b) => a.t - b.t); const m = s.length >> 1; return [s.slice(0, m), s.slice(m)]; };

const feats = new Map();
for (const t of tfs) for (const r of data[t]) {
  for (const k of Object.keys(r.f)) feats.set(k, (x) => x.f[k]);
}
feats.set('Çekirdek 4/4', (x) => (x.core === 4 ? 1 : x.core <= 2 ? -1 : 0));
feats.set('QQE rengi yönde', (x) => (x.qqeC ? 1 : -1));
feats.set('Dyna rengi yönde', (x) => (x.dynaC ? 1 : -1));
feats.set('WT açıklık ≥3 / <1', (x) => (x.gap >= 3 ? 1 : x.gap < 1 ? -1 : 0));
feats.set('WT seviye -60..-30', (x) => (x.lvl >= -60 && x.lvl < -30 ? -1 : 0));
feats.set('Hacim ≥1.5x / <0.8x', (x) => (x.vol >= 1.5 ? 1 : x.vol < 0.8 ? -1 : 0));
feats.set('Alıcı oranı ≥%55 / <%45', (x) => (x.takerD >= 0.55 ? 1 : x.takerD < 0.45 ? -1 : 0));
feats.set('RSI aşırı (>75)', (x) => (x.rsiD > 75 ? -1 : 0));

const out = [];
for (const [name, fn] of feats) {
  const row = { name };
  for (const t of tfs) {
    const rows = data[t].filter((x) => fn(x) !== undefined);
    if (!rows.length) { row[t] = null; continue; }
    const [a, b] = half(rows);
    const d = (rs) => avg(rs.filter((x) => fn(x) === 1)) - avg(rs.filter((x) => fn(x) === -1));
    const p = rows.filter((x) => fn(x) === 1), m = rows.filter((x) => fn(x) === -1);
    row[t] = { diff: d(rows), d1: d(a), d2: d(b), np: p.length, nm: m.length, wp: p.filter((x) => x.win).length / p.length, wm: m.filter((x) => x.win).length / m.length };
  }
  out.push(row);
}
const fmt = (c) => (c ? `${(c.diff >= 0 ? '+' : '') + c.diff.toFixed(3)} (${c.d1 >= 0 ? '+' : ''}${c.d1.toFixed(2)}/${c.d2 >= 0 ? '+' : ''}${c.d2.toFixed(2)}) %${(c.wp * 100).toFixed(0)}-%${(c.wm * 100).toFixed(0)}` : '-').padEnd(34);
console.log('Gösterge'.padEnd(26) + tfs.map((t) => `${t}: lehte−aleyhte R (eski/yeni) kazanma`.padEnd(34)).join(''));
for (const r of out.sort((a, b) => tfs.reduce((s, t) => s + (b[t]?.diff || 0), 0) - tfs.reduce((s, t) => s + (a[t]?.diff || 0), 0))) {
  console.log(r.name.padEnd(26) + tfs.map((t) => fmt(r[t])).join(''));
}
fs.writeFileSync(new URL('./ind-sonuc.json', import.meta.url), JSON.stringify(out, null, 1));
