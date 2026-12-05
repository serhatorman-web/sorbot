// Gerçek destek/direnç seviyeleri (kullanıcı 02.12: "giriş, TP ve stop gerçek destek/dirençlerle").
// Kaynaklar: sinyal zaman dilimi + üst zaman dilimlerinin salınım tepe/dipleri (pivot) ve önceki günün tepe/dibi.
// Birbirine 0.3 ATR'den yakın seviyeler tek bölge sayılır; bölgenin gücü = dokunuş sayısı (üst zaman dilimi daha ağır).
// Geleceği görmez: endT anına kadar KAPANMIŞ ve pivotu ONAYLANMIŞ mumlar kullanılır (aynı fonksiyon geçmiş testte de).
import { TF_MS, UPPER_TF } from './config.js';

const MS = { ...TF_MS, '1d': 864e5 };
export const TFL = { '5m': '5dk', '15m': '15dk', '1h': '1sa', '4h': '4sa', '1d': 'günlük' };
const PIV = { '5m': 5, '15m': 5, '1h': 5, '4h': 4, '1d': 3 }; // pivot: sağında/solunda bu kadar mum daha düşük/yüksek
const LOOK = 300;
const TP_MIN_R = [1, 2, 3]; // TP1/TP2/TP3 en az bu kadar R uzakta (kullanıcı 02.12) // her zaman diliminde geriye bakılan mum
const zaman = (t) => new Date(t + 3 * 36e5).toISOString().slice(5, 16).replace(/(\d+)-(\d+)T/, '$2.$1 '); // TR saati: 04.12 07:00
const W = [1, 2, 3]; // güç: sinyal tf 1, 1. üst tf 2, 2. üst tf 3

// Pivotlar bir kez hesaplanır, ind üzerinde saklanır. ok: pivotun onaylandığı an (sağdaki L mum kapanınca)
function pivotsOf(ind, tf, kucuk = false) {
  const key = kucuk ? '_piv2' : '_piv';
  if (ind[key]) return ind[key];
  const { t, h, l } = ind.k; const L = kucuk ? 2 : PIV[tf]; const out = [];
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
  return (ind[key] = out);
}

// Seviye bölgeleri: [{ p, lo, hi, str, n, tfs, day }] fiyata göre sıralı
export function srZones(inds, tf, endT, atr, look = LOOK) {
  const tfs = [tf, ...(UPPER_TF[tf] || [])].filter((x) => inds[x]?.k);
  const pts = [];
  tfs.forEach((x, n) => {
    for (const p of pivotsOf(inds[x], x)) if (p.ok <= endT && p.t >= endT - look * MS[x]) pts.push({ ...p, w: W[n] ?? 3 });
  });
  // Yakın tepe/dipler (kullanıcı 05.12, BTC 1sa LONG 43312: 14:00 tepesi 43912 ve 08:00 tepesi 45400 görülmüyordu, TP1 %17 uzağa
  // atladı): sinyal zaman diliminde sağında/solunda 2 mum daha düşük/yüksek olan salınımlar da seviye (güç 1). Büyük pivotla aynı
  // mum zaten varsa tekrar eklenmez.
  const buyuk = new Set(pts.filter((p) => p.tf === tf).map((p) => p.t + ':' + p.p));
  if (inds[tf]?.k) for (const p of pivotsOf(inds[tf], tf, true)) if (p.ok <= endT && p.t >= endT - look * MS[tf] && !buyuk.has(p.t + ':' + p.p)) pts.push({ ...p, w: 1 });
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
  if (z.n >= 2) parts.push(`${z.n} kez test edilmiş`); // kullanıcı 05.12: sayılar anlamlı olsun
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
  // Stop son mumların tepesi/dibi (kullanıcı 05.12, BTC 15dk SHORT: stop 45618 (%7.55) yerine son tepe 43584 olmalı):
  // son 3 mumun en yüksek tepesi (LONG'da en düşük dibi) girişten en az 0.5 ATR gerideyse stop onun 0.1 ATR ötesi;
  // çok yakınsa son 10 mum; o da yakınsa eski kural (güçlü destek/direnç bölgesi).
  const kk = inds[tf]?.k; let nn = kk ? kk.t.length : 0; while (nn > 0 && kk.t[nn - 1] + MS[tf] > endT) nn--; // sadece kapanmış mumlar
  // Gövde (açılış/kapanış) kullanılır, iğne değil (kullanıcı 05.12 BTW 4sa SHORT: stop grafikte 3.20 = son 3 mumun gövde tepesi;
  // iğne 3.48 alınınca stop %40 çıkıyordu). Stop tam gövde ucunda, ATR payı eklenmez.
  const bh = (i) => Math.max(kk.o[i], kk.c[i]), bl = (i) => Math.min(kk.o[i], kk.c[i]);
  const uc = (m) => { if (!nn) return NaN; let v = dir === 1 ? Infinity : -Infinity; for (let i = Math.max(0, nn - m); i < nn; i++) v = dir === 1 ? Math.min(v, bl(i)) : Math.max(v, bh(i)); return v; };
  // Son 3 mumun gövde ucu girişe 0.3 ATR'den yakınsa son 10 mum; o da yakınsa girişin ötesindeyse yine son 10 mum (uzak bölgeye gitmez)
  const mumStop = [[3, 0.3], [10, 0.3], [10, 0.05]].map(([m, k]) => [m, uc(m), k]).find(([, p, k]) => Number.isFinite(p) && (E - p) * dir >= k * a);
  if (mumStop) { sl = mumStop[1]; slLabel = `son ${mumStop[0]} mumun gövde ${dir === 1 ? 'dibi' : 'tepesi'}`; } else
  if (sz) { sl = edge(sz) - dir * 0.25 * a; slLabel = zoneLabel(sz, dir === 1 ? 'destek' : 'direnç'); } else {
    const k = inds[tf].k; let n = k.t.length; while (n > 0 && k.t[n - 1] + MS[tf] > endT + MS[tf]) n--;
    const sw = dir === 1 ? Math.min(...k.l.slice(Math.max(0, n - 10), n)) : Math.max(...k.h.slice(Math.max(0, n - 10), n));
    if (!Number.isFinite(sw) || (E - sw) * dir <= 0) return { sl: null, near, zones };
    sl = sw - dir * 0.25 * a; slLabel = `son 10 mumun ${dir === 1 ? 'dibi' : 'tepesi'}`;
  }
  const R = Math.abs(E - sl);
  const edge2 = (z) => (dir === 1 ? z.lo : z.hi); // öndeki bölgenin yakın kenarı
  // TP'ler (kullanıcı 02.12: "TP'ler çok kısa"): TP1 en az 1R, TP2 en az 2R, TP3 en az 3R uzakta;
  // o mesafeden sonraki İLK gerçek seviye seçilir (güçlü/zayıf ayrımı yok: kullanıcı 05.12 BTC 1sa'da "güçlü" aranınca 45400 tepesi
  // atlanıp TP1 %17 uzağa gitti; yakındaki gerçek tepe/dip önce gelir). Yoksa tüm geçmiş; o da yoksa tam o R hedefi.
  const farAhead = far.filter((z) => (edge2(z) - E) * dir > 0).sort((x, y) => (x.p - y.p) * dir);
  const tps = [], tpLabels = [];
  // TP'ler mum gövdelerinin önceki tepe/dipleri (kullanıcı 05.12 BTW 4sa SHORT: "TP1 2.21, TP2-TP3 buna göre"; 2.21 = 04.12 07:00
  // mumunun gövde dibi). Geriye doğru yürünür: TP1 girişin ötesindeki EN SON gövde dibi (SHORT) / tepesi (LONG), TP2/TP3 ondan
  // daha öteki önceki dip/tepeler. Seviye TP1 uzaklığının 3 katından uzaksa TP1 uzaklığı adımlarıyla (2x, 3x) tamamlanır.
  if (nn) {
    const D = 2, gb = dir === 1 ? bh : bl;
    let lim = E + dir * 0.3 * a;
    for (let j = nn - 1 - D; j >= Math.max(D, nn - 300) && tps.length < 3; j--) {
      const p = gb(j); let piv = true;
      for (let q = j - D; q <= j + D && piv; q++) if (q !== j && (gb(q) - p) * dir > 0) piv = false; // eşit komşu olur (mum bir öncekinin kapanışından açılır)
      if (!piv || (p - lim) * dir < 0) continue;
      if (tps.length && Math.abs(p - E) > 3 * Math.abs(tps[0] - E)) break;
      tps.push(p); tpLabels.push(`${TFL[tf] || tf} gövde ${dir === 1 ? 'tepesi' : 'dibi'} (${zaman(kk.t[j])})`); lim = p + dir * 0.3 * a;
    }
    const d1 = tps.length ? Math.abs(tps[0] - E) : 0;
    while (tps.length && tps.length < 3) { const n = tps.at(-1) + dir * d1; tps.push(dir === 1 ? n : Math.max(n, tps.at(-1) * 0.5)); tpLabels.push('önceki TP + TP1 uzaklığı kadar (arada seviye yok)'); }
  }
  let prev = E;
  if (!tps.length) for (const m of TP_MIN_R) {
    const minP = E + dir * Math.max(m * R, Math.abs(prev - E) + 0.5 * R);
    const past = (z) => (edge2(z) - dir * 0.1 * a - minP) * dir >= 0;
    // Seviye bu hedefin 1R ötesinden de uzaksa (çöküş/fırlama sonrası boşluk) seviye beklenmez, R hedefi kullanılır
    // (BTC 1sa 05.12: TP2 %15, TP3 %20 uzaktaydı; geçmiş 2244 sinyalde TP ulaşma arttı, ortalama getiri aynı)
    const cap = minP + dir * R; const yakin = (z) => past(z) && (edge2(z) - dir * 0.1 * a - cap) * dir <= 0;
    const z = ahead.find(yakin) || farAhead.find(yakin);
    if (z) { tps.push(edge2(z) - dir * 0.1 * a); tpLabels.push(zoneLabel(z, dir === 1 ? 'direnç' : 'destek')); }
    // SHORT'ta R katı hedef fiyatı sıfırın altına düşebiliyordu (kullanıcı 05.12 "TP'lerde sorun var": EVAA/BULLA çöküşte stop %90-300,
    // TP3 eksi fiyat). Hedef bir önceki TP'nin (TP1'de girişin) yarısının altına düşüyorsa yarısına konur: hiçbir zaman ≤ 0 olmaz,
    // sıra bozulmaz, normal sinyallerde değişiklik yok.
    else { tps.push(dir === 1 ? minP : Math.max(minP, prev * 0.5)); tpLabels.push(`riskin ${m} katı hedef (yakında seviye yok)`); }
    prev = tps[tps.length - 1];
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
