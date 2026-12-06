// 📅 Ekonomik takvim · SORBOT Haber kanalı (kullanıcı 06.12: "haber kanalına günlük ekonomik takvim gelsin, veriler açıklanınca
// canlı veriler gelsin, verilerin ne anlattığı güzel bir takvim olsun").
//  · takvimGonder: her gün TR 09:00'dan sonraki ilk taramada (index.js) günün önemli verileri: saat, beklenti, önceki, ne ölçtüğü.
//  · veriGonder: her dakika (fast.js + index.js); saati gelen veri açıklanınca sonucu + beklentiye göre ne anlattığı.
// Kaynak: Nasdaq ekonomik takvim (anahtar gerekmez). Saatler sabit UTC-5 verilir; date=G+1 sorgusu G gününün verilerini döndürür.
import { config } from './config.js';
import { send } from './telegram.js';

const HR = '━━━━━━━━━━━━━━━━━━';
const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const saat = (t) => new Date(t).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
const trGun = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' }); // YYYY-MM-DD
const BAYRAK = { 'United States': '🇺🇸', 'Euro Zone': '🇪🇺', 'United Kingdom': '🇬🇧', Japan: '🇯🇵' };
const ONEM = { 3: '🔴 Yüksek', 2: '🟠 Orta' };

// yon: beklentinin ÜSTÜNDE gelirse kripto/borsa için genel etkisi (+1 olumlu, -1 olumsuz). ust/alt: beklenti üstü/altı ne anlatır.
const ENF = { yon: -1, ust: 'Enflasyon beklenenden yüksek: Fed faiz indirimini erteleyebilir, dolar ve tahvil faizleri yükselebilir.', alt: 'Enflasyon beklenenden düşük: Fed\'in faiz indirme alanı genişler, dolar zayıflayabilir.' };
const ISTIHDAM = { yon: -1, ust: 'İş piyasası beklenenden güçlü: ekonomi sağlam ama Fed\'in faiz indirmesi için acele etmesine gerek kalmaz.', alt: 'İş piyasası beklenenden zayıf: ekonomi yavaşlıyor, Fed\'in faiz indirme ihtimali artar.' };
const BUYUME = { yon: 1, ust: 'Ekonomik aktivite beklenenden güçlü: büyüme ve şirket kârları için olumlu.', alt: 'Ekonomik aktivite beklenenden zayıf: yavaşlama/durgunluk endişesi artabilir.' };
const FAIZ = { yon: -1, ust: 'Faiz beklenenden yüksek: para sıkılaşıyor, dolar güçlenir; riskli varlıklar baskı görebilir.', alt: 'Faiz beklenenden düşük: para gevşiyor, piyasaya likidite gelir; riskli varlıklar için olumlu.' };
const OLAYLAR = [
  { re: /^Fed Interest Rate Decision$/i, ad: 'Fed Faiz Kararı', onem: 3, ne: 'ABD Merkez Bankası\'nın politika faizi. Dünyadaki tüm piyasaların yönünü belirleyen en önemli karar.', ...FAIZ },
  { re: /^FOMC Statement$/i, ad: 'FOMC Karar Metni', onem: 3, ne: 'Fed\'in faiz kararı gerekçesi; gelecek indirim/artırım sinyalleri buradan okunur.' },
  { re: /^FOMC Press Conference$/i, ad: 'Fed Başkanı Basın Toplantısı', onem: 3, ne: 'Fed Başkanı\'nın açıklamaları; sert (şahin) ya da yumuşak (güvercin) ton piyasada ani hareket yapabilir.' },
  { re: /^FOMC Meeting Minutes$/i, ad: 'FOMC Toplantı Tutanakları', onem: 2, ne: 'Önceki Fed toplantısının detayları; üyelerin faiz görüşlerini gösterir.' },
  { re: /^CPI$/i, ad: 'TÜFE (Enflasyon)', onem: 3, ne: 'Tüketici fiyatlarındaki değişim. Fed\'in faiz kararında baktığı ana enflasyon verisi.', ...ENF },
  { re: /^Core CPI$/i, ad: 'Çekirdek TÜFE', onem: 3, ne: 'Gıda ve enerji hariç enflasyon; fiyat baskısının kalıcı olup olmadığını gösterir.', ...ENF },
  { re: /^PPI$/i, ad: 'ÜFE (Üretici Fiyatları)', onem: 2, ne: 'Üreticilerin fiyat değişimi; ileride tüketici enflasyonuna yansıyacak baskının öncü göstergesi.', ...ENF },
  { re: /^Core PPI$/i, ad: 'Çekirdek ÜFE', onem: 2, ne: 'Gıda ve enerji hariç üretici fiyatları.', ...ENF },
  { re: /^PCE Price index$/i, ad: 'PCE Fiyat Endeksi', onem: 2, ne: 'Kişisel tüketim harcamaları enflasyonu; Fed\'in hedef aldığı enflasyon ölçüsü.', ...ENF },
  { re: /^Core PCE Price Index$/i, ad: 'Çekirdek PCE', onem: 3, ne: 'Fed\'in en çok takip ettiği enflasyon verisi (gıda ve enerji hariç); hedef %2.', ...ENF },
  { re: /^Nonfarm Payrolls$/i, ad: 'Tarım Dışı İstihdam (NFP)', onem: 3, ne: 'Ayda kaç yeni iş yaratıldığı; ABD ekonomisinin nabzı, piyasada en sert hareket yaptıran verilerden.', ...ISTIHDAM },
  { re: /^Unemployment Rate$/i, ad: 'İşsizlik Oranı', onem: 3, ne: 'İş arayıp bulamayanların oranı; yükselmesi ekonominin soğuduğunu gösterir.', yon: 1, ust: 'İşsizlik beklenenden yüksek: ekonomi soğuyor, Fed\'in faiz indirme ihtimali artar.', alt: 'İşsizlik beklenenden düşük: iş piyasası sıkı, Fed faiz indirmekte acele etmeyebilir.' },
  { re: /^Average Hourly Earnings$/i, ad: 'Saatlik Ortalama Kazanç', onem: 2, ne: 'Ücret artışı; hızlı yükselirse enflasyonu besler.', ...ENF },
  { re: /^Initial Jobless Claims$/i, ad: 'Haftalık İşsizlik Başvuruları', onem: 2, ne: 'Bir haftada ilk kez işsizlik maaşına başvuranlar; iş piyasasının haftalık ateşi.', yon: 1, ust: 'Başvurular beklenenden fazla: işten çıkarmalar artıyor, Fed\'in faiz indirme ihtimali yükselir.', alt: 'Başvurular beklenenden az: iş piyasası güçlü, Fed faiz indirmekte acele etmeyebilir.' },
  { re: /^ADP Nonfarm Employment Change$/i, ad: 'ADP Özel Sektör İstihdamı', onem: 2, ne: 'Özel sektörde yaratılan iş sayısı; Cuma günkü NFP\'nin habercisi sayılır.', ...ISTIHDAM },
  { re: /^JOLTs Job Openings$/i, ad: 'JOLTS Açık İş İlanları', onem: 2, ne: 'Doldurulmayı bekleyen iş sayısı; iş gücü talebini gösterir.', ...ISTIHDAM },
  { re: /^GDP$/i, ad: 'GSYH (Gayri Safi Yurt İçi Hasıla · Büyüme)', onem: 3, ne: 'Ekonominin çeyreklik büyüme hızı (yıllıklandırılmış).', ...BUYUME },
  { re: /^ISM Manufacturing PMI$/i, ad: 'ISM İmalat PMI', onem: 2, ne: 'Fabrika yöneticileri anketi; 50 üstü büyüme, 50 altı daralma demek.', ...BUYUME },
  { re: /^ISM Non-Manufacturing PMI$/i, ad: 'ISM Hizmet PMI', onem: 2, ne: 'Hizmet sektörü anketi (ekonominin ~%70\'i); 50 üstü büyüme, 50 altı daralma.', ...BUYUME },
  { re: /^Retail Sales$/i, ad: 'Perakende Satışlar', onem: 2, ne: 'Mağaza ve online satışlar; ABD ekonomisinin motoru olan tüketicinin gücünü gösterir.', ...BUYUME },
  { re: /^Michigan Consumer Sentiment$/i, ad: 'Michigan Tüketici Güveni', onem: 2, ne: 'Tüketicilerin ekonomiye bakışı; harcama eğiliminin öncü göstergesi.', ...BUYUME },
  { re: /^CB Consumer Confidence$/i, ad: 'Tüketici Güveni (CB)', onem: 2, ne: 'Conference Board tüketici güven endeksi; harcama eğiliminin öncü göstergesi.', ...BUYUME },
  { re: /^ECB Interest Rate Decision$/i, ulke: 'Euro Zone', ad: 'ECB Faiz Kararı', onem: 3, ne: 'Avrupa Merkez Bankası\'nın politika faizi; euro/dolar paritesini ve küresel likiditeyi etkiler.', ...FAIZ },
  // 🇯🇵 Japonya (kullanıcı 06.12: 'japonyayı da ekle'): TR saatiyle gece/sabah açıklanır → günün takviminde 'yarın sabah' olarak görünür
  { re: /^BoJ Interest Rate Decision$/i, ulke: 'Japan', ad: 'BoJ Faiz Kararı', onem: 3, ne: 'Japonya Merkez Bankası\'nın politika faizi. Faiz artışı yeni güçlendirir; ucuz yenle kurulan "carry trade" pozisyonları çözülürse küresel piyasalar sert sarsılabilir.', yon: -1, ust: 'BoJ faizi beklenenden yüksek: yen güçlenir, ucuz yenle alınan riskli pozisyonlar (carry trade) kapatılabilir.', alt: 'BoJ faizi beklenenden düşük: yen zayıf kalır, küresel ucuz likidite sürer.' },
  { re: /^BoJ Monetary Policy Statement$/i, ulke: 'Japan', ad: 'BoJ Para Politikası Metni', onem: 2, ne: 'Japonya Merkez Bankası\'nın karar gerekçesi ve gelecek faiz sinyalleri.' },
  { re: /^BoJ Press Conference$/i, ulke: 'Japan', ad: 'BoJ Başkanı Basın Toplantısı', onem: 2, ne: 'BoJ Başkanı\'nın açıklamaları; yen ve küresel piyasalarda ani hareket yapabilir.' },
  { re: /^(National )?Core CPI$/i, ulke: 'Japan', ad: 'Japonya Çekirdek TÜFE', onem: 2, ne: 'Japonya\'da taze gıda hariç enflasyon; BoJ\'un faiz artırma kararında baktığı ana veri.', ...ENF, ust: 'Japonya enflasyonu beklenenden yüksek: BoJ\'un faiz artırma ihtimali artar, yen güçlenebilir.', alt: 'Japonya enflasyonu beklenenden düşük: BoJ faiz artırımını erteleyebilir.' },
  { re: /^Tokyo Core CPI$/i, ulke: 'Japan', ad: 'Tokyo Çekirdek TÜFE', onem: 2, ne: 'Tokyo enflasyonu; ülke geneli enflasyonun bir ay önceden habercisi.', ...ENF, ust: 'Tokyo enflasyonu beklenenden yüksek: BoJ\'un faiz artırma ihtimali artar, yen güçlenebilir.', alt: 'Tokyo enflasyonu beklenenden düşük: BoJ faiz artırımını erteleyebilir.' },
  { re: /Interest Rate Decision/i, ulke: 'United Kingdom', ad: 'BoE Faiz Kararı', onem: 2, ne: 'İngiltere Merkez Bankası\'nın politika faizi.', ...FAIZ },
];

const sayi = (s) => { const t = String(s ?? '').replace(/&nbsp;/g, '').trim(); if (!t) return null; const n = parseFloat(t.replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const yaz = (s) => String(s ?? '').replace(/&nbsp;/g, '').trim();

async function nasdaq(gun) { // gun: YYYY-MM-DD (UTC-5 günü) → o günün satırları
  const d = new Date(Date.parse(gun + 'T12:00:00Z') + 86400e3).toISOString().slice(0, 10);
  const r = await fetch(`https://api.nasdaq.com/api/calendar/economicevents?date=${d}`, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`nasdaq takvim ${r.status}`);
  return (await r.json()).data?.rows || [];
}

// Satırları sözlükle eşleştir → { id, t (UTC ms), ulke, ad, tanim, gercek, beklenti, onceki }
function olaylar(gun, rows) {
  const out = [];
  for (const r of rows) {
    const m = /^(\d\d):(\d\d)$/.exec(r.gmt || ''); if (!m) continue;
    const ulke = r.country; const tanim = OLAYLAR.find((o) => o.re.test(r.eventName.trim()) && (o.ulke ? o.ulke === ulke : ulke === 'United States'));
    if (!tanim) continue;
    const t = Date.parse(`${gun}T${m[1]}:${m[2]}:00Z`) + 5 * 36e5;
    out.push({ id: `${gun}|${ulke}|${r.eventName.trim()}|${r.gmt}`, t, ulke, isim: r.eventName.trim(), tanim, gercek: yaz(r.actual), beklenti: yaz(r.consensus), onceki: yaz(r.previous) });
  }
  // Aynı ad + saatte iki satır (ör. CPI aylık ve yıllık): önceki değeri küçük olan aylık
  const gruplar = new Map(); for (const e of out) { const k = e.tanim.ad + e.t; gruplar.set(k, [...(gruplar.get(k) || []), e]); }
  for (const g of gruplar.values()) if (g.length === 2) {
    const [a, y] = [...g].sort((p, q) => Math.abs(sayi(p.onceki) ?? 0) - Math.abs(sayi(q.onceki) ?? 0));
    a.ek = 'aylık'; y.ek = 'yıllık'; a.id += '|a'; y.id += '|y';
  }
  return out.sort((a, b) => a.t - b.t || OLAYLAR.indexOf(a.tanim) - OLAYLAR.indexOf(b.tanim) || (a.ek === 'yıllık') - (b.ek === 'yıllık'));
}
const baslik = (e) => `${e.tanim.ad}${e.ek ? ` (${e.ek})` : ''}`;

// 📅 Günlük takvim: TR 09:00 sonrası ilk taramada bir kez
export async function takvimGonder(state, now = Date.now()) {
  const kanal = config.channels.HABER; const gun = trGun(now);
  state.takvim ||= {};
  if (!kanal || state.takvim.gun === gun || Number(saat(now).slice(0, 2)) < 9) return false;
  const liste = olaylar(gun, await nasdaq(gun));
  state.takvim = { gun, olaylar: liste.map((e) => ({ id: e.id, t: e.t, veri: !!(e.beklenti || e.onceki) })), giden: [] };
  if (!liste.length) return false; // hafta sonu / önemli veri yok → mesaj yok
  const tarih = new Date(now).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', weekday: 'long' });
  const L = [`📅 <b>GÜNLÜK EKONOMİK TAKVİM</b>`, `🗓 ${tarih} · <i>saatler Türkiye saati</i>`, HR];
  for (const e of liste) {
    L.push('', `🕐 <b>${saat(e.t)}</b>${trGun(e.t) !== gun ? ' <i>(yarın sabah)</i>' : ''} · ${BAYRAK[e.ulke] || ''} <b>${esc(baslik(e))}</b> · ${ONEM[e.tanim.onem]}`);
    const bv = [e.beklenti && `🎯 Beklenti: <b>${esc(e.beklenti)}</b>`, e.onceki && `⏮ Önceki: ${esc(e.onceki)}`].filter(Boolean);
    if (bv.length) L.push(bv.join('  ·  '));
    if (!e.ek || e.ek === 'aylık') L.push(`<i>ℹ️ ${esc(e.tanim.ne)}</i>`);
  }
  L.push('', HR, '🔔 <i>Veriler açıklandığı anda sonuç ve yorumu bu kanalda canlı paylaşılır.</i>');
  await send(L.join('\n'), kanal);
  return true;
}

// 🔔 Canlı veri: saati gelmiş ve henüz gönderilmemiş veriler açıklandıysa tek mesajda (aynı dakika açıklananlar birlikte)
export async function veriGonder(state, now = Date.now()) {
  const kanal = config.channels.HABER; const tk = state.takvim;
  if (!kanal || !tk?.olaylar?.length) return 0;
  const bekleyen = tk.olaylar.filter((e) => e.veri && !tk.giden.includes(e.id) && e.t <= now + 30e3 && now - e.t < 90 * 60e3);
  if (!bekleyen.length) return 0; // saati gelen veri yoksa Nasdaq'a istek atılmaz
  const hazir = olaylar(tk.gun, await nasdaq(tk.gun)).filter((e) => bekleyen.some((b) => b.id === e.id) && sayi(e.gercek) != null);
  if (!hazir.length) return 0;
  const L = [`🔔 <b>VERİ AÇIKLANDI</b> · ${BAYRAK[hazir[0].ulke] || ''} ${saat(hazir[0].t)}`, HR];
  const yorumlu = new Set(); // aylık/yıllık çiftinde yorum bir kez (beklentiden sapan ilk satırda)
  for (const e of hazir) {
    const g = sayi(e.gercek), b = sayi(e.beklenti), o = sayi(e.onceki); const ref = b ?? o; const refAd = b != null ? 'beklentinin' : 'önceki değerin';
    L.push('', `📊 <b>${esc(baslik(e))}</b>`, `✅ Açıklanan: <b>${esc(e.gercek)}</b>`);
    const bv = [e.beklenti && `🎯 Beklenti: ${esc(e.beklenti)}`, e.onceki && `⏮ Önceki: ${esc(e.onceki)}`].filter(Boolean);
    if (bv.length) L.push(bv.join('  ·  '));
    if (ref == null) continue;
    const yon = Math.abs(g - ref) < 1e-9 ? 0 : g > ref ? 1 : -1;
    if (!yon) { L.push(`⚖️ <b>${refAd[0].toUpperCase() + refAd.slice(1)} aynısı</b>: sürpriz yok, piyasa etkisi sınırlı kalabilir.`); continue; }
    L.push(`${yon > 0 ? '📈' : '📉'} ${refAd[0].toUpperCase() + refAd.slice(1)} <b>${yon > 0 ? 'üzerinde' : 'altında'}</b>`);
    if (e.tanim.ust && !yorumlu.has(e.tanim)) {
      yorumlu.add(e.tanim);
      const etki = e.tanim.yon * yon;
      L.push(`💬 <i>${esc(yon > 0 ? e.tanim.ust : e.tanim.alt)}</i>`);
      L.push(etki > 0 ? '🟢 Kripto ve borsa için genelde <b>olumlu</b> karşılanır' : '🔴 Kripto ve borsa için genelde <b>baskı</b> unsuru');
    }
  }
  L.push('', HR, '<i>ℹ️ Piyasanın ilk tepkisi sert ve kısa süreli olabilir; yorum genel eğilimi anlatır, yatırım tavsiyesi değildir.</i>');
  await send(L.join('\n'), kanal);
  tk.giden.push(...hazir.map((e) => e.id));
  return hazir.length;
}
