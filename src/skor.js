// İşlem skoru özellikleri: her biri sinyal yönüne göre +1 lehte / 0 nötr / -1 aleyhte.
// Aynı fonksiyon hem geçmiş testte (tools/skor-agirlik.mjs) hem canlı sinyalde (analyze.js tradeScore) kullanılır.
// 02.12: 'Çekirdek onay' (WaveTrend+RSI+StochRSI+MACD sayısı) kullanıcı isteğiyle kaldırıldı; kalan ağırlıklar 100'e ölçeklendi.
// 02.12: kullanıcı isteğiyle WaveTrend, StochRSI, DynaRange, QQE MOD skora 3er puanla eklendi (testte etkileri ~0, eşik ≥50 biraz gevşedi); önceki: ../veri/skor-agirlik-0212-oncesi.json
// 02.12: SSL Hybrid (baseline+SSL1+SSL2 yönünde) 5 puanla eklendi; testte 15dk hafif olumlu, 1sa/4sa etkisiz. Önceki: ../veri/skor-agirlik-ssl-oncesi.json
// Supertrend dönüşlerinde test (../veri/ind-veri-st-*.json, görülmemiş yarı): skor≥50 1sa +0.157R (çekirdekli +0.168R), fark önemsiz.
// StochRSI ve WaveTrend tek başına aday yapıldığında da ağırlık almadı (Supertrend verisinde etkisiz).
// 03.12: kullanıcı isteğiyle momentum ağırlığı artırıldı (büyük trend 36→22, kısa trend 23→18, momentum 25→45, para akışı 16→15); ETH 15dk 17:00 TrendFlex AL 41→~58. Önceki: ../veri/skor-agirlik-0312-oncesi.json
// MA50 ve MA200 yok: EMA50/EMA200 ile %87-90 aynı yönü gösteriyor, sonuç aynı; kullanıcı EMA50/EMA200 kullanıyor (02.12)
export const FEATURES = [
  'Üst trend 1', 'Üst trend 2', 'BTC yönü', 'Kendi trendi',
  'RSI', 'StochRSI', 'MACD', 'EMA50', 'EMA200', 'Supertrend', 'OBV', 'CCI', 'CMF', 'EWO',
  'Momentum', 'VWAP', 'Hacim', 'Ichimoku', 'QQE MOD', 'DynaRange',
  'WaveTrend', 'WT açıklığı', 'Hacim gücü', 'Alıcı oranı', 'SSL Hybrid',
];

// r: { f: {göstergeAdı: oy*yön, 'Üst1 trend (..)', 'Üst2 trend (..)', BTC, 'Kendi trendi'}, core, gap, vol, takerD }
export function featuresOf(r) {
  const f = r.f || {};
  const up = Object.keys(f).filter((k) => k.startsWith('Üst')).sort();
  const v = (k) => f[k] || 0;
  const out = {
    'Üst trend 1': up[0] ? v(up[0]) : 0,
    'Üst trend 2': up[1] ? v(up[1]) : up[0] ? v(up[0]) : 0, // 4sa'da tek üst trend (1gün) iki yere de sayılır
    'BTC yönü': v('BTC'),
    'Kendi trendi': v('Kendi trendi'),
    'WT açıklığı': r.gap >= 3 ? 1 : r.gap < 1 ? -1 : 0,
    'Hacim gücü': r.vol >= 1.5 ? 1 : r.vol < 0.8 ? -1 : 0,
    'Alıcı oranı': r.takerD >= 0.55 ? 1 : r.takerD < 0.45 ? -1 : 0,
    // SSL Hybrid (kullanıcı 02.12): baseline + SSL1 + SSL2 hepsi sinyal yönünde (AL→mavi) +1 · baseline ters -1 · diğer 0
    'SSL Hybrid': r.ssl ?? 0,
  };
  for (const k of FEATURES) if (!(k in out)) out[k] = v(k);
  return out;
}

// Ağırlıklar (toplam 100): tools/skor-agirlik.mjs geçmiş testten üretir
import fs from 'node:fs';
export const SKOR_AGIRLIK = JSON.parse(fs.readFileSync(new URL('./skor-agirlik.json', import.meta.url), 'utf8'));
