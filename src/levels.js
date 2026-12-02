// Gerçek destek/direnç seviyeleri (kullanıcı 02.12: "giriş, TP ve stop gerçek destek/dirençlerle").
// Kaynaklar: sinyal zaman dilimi + üst zaman dilimlerinin salınım tepe/dipleri (pivot) ve önceki günün tepe/dibi.
// Birbirine 0.3 ATR'den yakın seviyeler tek bölge sayılır; bölgenin gücü = dokunuş sayısı (üst zaman dilimi daha ağır).
// Geleceği görmez: endT anına kadar KAPANMIŞ ve pivotu ONAYLANMIŞ mumlar kullanılır (aynı fonksiyon geçmiş testte de).
import { TF_MS, UPPER_TF } from './config.js';

const MS = { ...TF_MS, '1d': 864e5 };
export const TFL = { '5m': '5dk', '15m': '15dk', '1h': '1sa', '4h': '4sa', '1d': 'günlük' };
const PIV = { '5m': 5, '15m': 5, '1h': 5, '4h': 4, '1d': 3 }; // pivot: sağında/solunda bu kadar mum daha düşük/yüksek
const LOOK = 300; // her zaman diliminde geriye bakılan mum
const W = [1, 2, 3]; // güç: sinyal tf 1, 1. üst tf 2, 2. üst tf 3

// Pivotlar bir kez hesaplanır, ind üzerinde saklanır. ok: pivotun onaylandığı an (sağdaki L mum kapanınca)
function pivotsOf(ind, tf) {
  if (ind._piv) return ind._piv;
  const { t, h, l } = ind.k; const L = PIV[tf]; const out = [];
  for (let j = L; j < t.length - L; j++) {
    let hi = true, lo = true;
    for (let q = j - L; q <= j + L && (hi || lo); q++) {
      if (q === j) continue;
      if (h[q] >= h[j]) hi = false;
      if (l[q] <= l[j]) lo = false;
    }
    const ok = t[j + L] + MS[tf];
    if (hi) out.push({ p: h[j], tf, ok, t: t[j] });
    if (lo) out.push({ p: l[j], tf, ok, t: t[j] });
  }
  return (ind._piv = out);
}

// Seviye bölgeleri: [{ p, lo, hi, str, n, tfs, day }] fiyata göre sıralı
export function srZones(inds, tf, endT, atr, look = LOOK) {
  const tfs = [tf, ...(UPPER_TF[tf] || [])].filter((x) => inds[x]?.k);
  const pts = [];
  tfs.forEach((x, n) => {
    for (const p of pivotsOf(inds[x], x)) if (p.ok <= endT && p.t >= endT - look * MS[x]) pts.push({ ...p, w: W[n] ?? 3 });
  });
  // Önceki günün tepe/dibi
  const D = inds['1d']?.k;
  if (D) {
    let d = D.t.length - 1; while (d >= 0 && D.t[d] + MS['1d'] > endT) d--;
    if (d >= 0) { pts.push({ p: D.h[d], tf: '1d', w: 2, day: 'dünkü tepe' }); pts.push({ p: D.l[d], tf: '1d', w: 2, day: 'dünkü dip' }); }
  }
  pts.sort((a, b) => a.p - b.p);
  const tol = 0.3 * atr; const zones = [];
  for (const p of pts) {
    const z = zones[zones.length - 1];
    if (z && p.p - z.hi <= tol && p.p - z.lo <= atr) { z.items.push(p); z.hi = p.p; } else zones.push({ lo: p.p, hi: p.p, items: [p] });
  }
  return zones.map((z) => {
    const its = z.items;
    return { p: its.reduce((s, x) => s + x.p * x.w, 0) / its.reduce((s, x) => s + x.w, 0), lo: z.lo, hi: z.hi,
      str: its.reduce((s, x) => s + x.w, 0), n: its.filter((x) => !x.day).length,
      tfs: [...new Set(its.filter((x) => !x.day).map((x) => x.tf))].sort((x, y) => MS[x] - MS[y]), day: its.find((x) => x.day)?.day };
  });
}

// Mesaj için açıklama: "4sa direnç · 3 test" / "1sa+4sa destek · dünkü dip"
export function zoneLabel(z, role) {
  const parts = [];
  if (z.tfs.length) parts.push(`${z.tfs.map((x) => TFL[x]).join('+')} ${role}`);
  if (z.n >= 2) parts.push(`${z.n} test`);
  if (z.day) parts.push(z.day);
  return parts.join(' · ') || role;
}

/**
 * Seviyelere göre plan. dir 1 LONG / -1 SHORT. E giriş, a ATR (sinyal tf).
 * Stop: girişin arkasındaki ilk güçlü (≥2) bölgenin 0.25 ATR ötesi (bölge 0.5–3.5 ATR arasında olmalı).
 * TP: yön tarafındaki ilk 3 güçlü bölgenin 0.1 ATR önü (girişten ≥0.3 ATR). Eksik TP → son TP'den R katı.
 * Dönen: { sl, slLabel, tps, tpLabels, near, pull, warn } · sl null sadece hiç veri yoksa
 */
export function srPlan(inds, tf, endT, dir, E, a, minStr = 2) {
  const zones = srZones(inds, tf, endT, a);
  const behind = zones.filter((z) => (E - (dir === 1 ? z.lo : z.hi)) * dir >= 0.5 * a).sort((x, y) => (y.p - x.p) * dir);
  const ahead = zones.filter((z) => ((dir === 1 ? z.lo : z.hi) - E) * dir >= 0.3 * a).sort((x, y) => (x.p - y.p) * dir);
  const edge = (z) => (dir === 1 ? z.lo : z.hi);
  // Stop bölgesi (kullanıcı 02.12: bütün sinyallerde gerçek seviye): güçlü ve 3.5 ATR içinde → zayıf da olur → daha uzak → tüm geçmiş
  const far = srZones(inds, tf, endT, a, 100000);
  const behindFar = far.filter((z) => (E - edge(z)) * dir >= 0.5 * a).sort((x, y) => (y.p - x.p) * dir);
  const sz = behind.find((z) => z.str >= minStr && (E - edge(z)) * dir <= 3.5 * a)
    || behind.find((z) => (E - edge(z)) * dir <= 3.5 * a) || behind[0] || behindFar[0];
  // En yakın seviyeler (giriş satırı için, güç şartı yok)
  const near = {
    behind: zones.filter((z) => (E - z.p) * dir > 0).sort((x, y) => (y.p - x.p) * dir)[0] || null,
    ahead: zones.filter((z) => (z.p - E) * dir > 0).sort((x, y) => (x.p - y.p) * dir)[0] || null,
  };
  // Hiç bölge yoksa: son 10 mumun gerçek dibi/tepesi (ATR sınırı uygulanmadan)
  let sl, slLabel;
  if (sz) { sl = edge(sz) - dir * 0.25 * a; slLabel = zoneLabel(sz, dir === 1 ? 'destek' : 'direnç'); } else {
    const k = inds[tf].k; let n = k.t.length; while (n > 0 && k.t[n - 1] + MS[tf] > endT + MS[tf]) n--;
    const sw = dir === 1 ? Math.min(...k.l.slice(Math.max(0, n - 10), n)) : Math.max(...k.h.slice(Math.max(0, n - 10), n));
    if (!Number.isFinite(sw) || (E - sw) * dir <= 0) return { sl: null, near, zones };
    sl = sw - dir * 0.25 * a; slLabel = `son 10 mumun ${dir === 1 ? 'dibi' : 'tepesi'}`;
  }
  const R = Math.abs(E - sl);
  const edge2 = (z) => (dir === 1 ? z.lo : z.hi); // öndeki bölgenin yakın kenarı
  // TP en az 0.25R uzakta olmalı (daha yakın seviye komisyonu karşılamaz; mesajda "hemen önde" uyarısı olarak görünür)
  const okTp = (z) => (edge2(z) - E) * dir >= 0.25 * R + 0.1 * a;
  const tz = ahead.filter((z) => z.str >= minStr && okTp(z)).slice(0, 3);
  // 3 güçlü seviye yoksa: daha zayıf seviyeler, sonra tüm geçmişin seviyeleri (son TP'nin ötesinde)
  for (const pool of [ahead, far.filter((z) => (edge2(z) - E) * dir >= 0.3 * a).sort((x, y) => (x.p - y.p) * dir)]) {
    for (const z of pool) {
      if (tz.length >= 3) break;
      const lastE = tz.length ? edge2(tz[tz.length - 1]) : E;
      if (okTp(z) && (edge2(z) - lastE) * dir >= 0.3 * a && !tz.includes(z)) tz.push(z);
    }
  }
  const tps = tz.map((z) => edge2(z) - dir * 0.1 * a);
  const tpLabels = tz.map((z) => zoneLabel(z, dir === 1 ? 'direnç' : 'destek'));
  while (tps.length < 3) {
    const last = tps.length ? tps[tps.length - 1] : E;
    tps.push(last + dir * R); tpLabels.push(`${dir === 1 ? 'üstte' : 'altta'} hiç seviye yok (fiyat tüm verinin ${dir === 1 ? 'zirvesinde' : 'dibinde'}) · +1R`);
  }
  // Geri çekilme girişi: girişin arkasında, stoptan önce, 0.2–1.5 ATR uzaklıktaki güçlü bölgenin kenarı
  const pz = behind.concat(zones.filter((z) => (E - (dir === 1 ? z.hi : z.lo)) * dir >= 0.2 * a && (E - (dir === 1 ? z.lo : z.hi)) * dir < 0.5 * a))
    .filter((z) => z !== sz && z.str >= minStr && (E - (dir === 1 ? z.hi : z.lo)) * dir >= 0.2 * a && (E - (dir === 1 ? z.hi : z.lo)) * dir <= 1.5 * a && ((dir === 1 ? z.hi : z.lo) - sl) * dir > 0.3 * a)
    .sort((x, y) => (y.p - x.p) * dir)[0];
  const pull = pz ? { p: dir === 1 ? pz.hi : pz.lo, label: zoneLabel(pz, dir === 1 ? 'destek' : 'direnç') } : null;
  // Uyarı: hemen önde (0.5 ATR içinde) seviye varsa
  const ne = near.ahead && (dir === 1 ? near.ahead.lo : near.ahead.hi);
  const nz = near.ahead && Math.abs(ne - E) <= Math.max(0.5 * a, 0.25 * R) ? { p: ne, inside: (ne - E) * dir <= 0, label: zoneLabel(near.ahead, dir === 1 ? 'direnç' : 'destek') } : null;
  return { sl, slLabel, tps, tpLabels, near, pull, warn: nz, zones };
}
