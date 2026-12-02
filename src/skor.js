// İşlem skoru özellikleri: her biri sinyal yönüne göre +1 lehte / 0 nötr / -1 aleyhte.
// Aynı fonksiyon hem geçmiş testte (tools/skor-agirlik.mjs) hem canlı sinyalde (analyze.js tradeScore) kullanılır.
// MA50 ve MA200 yok: EMA50/EMA200 ile %87-90 aynı yönü gösteriyor, sonuç aynı; kullanıcı EMA50/EMA200 kullanıyor (02.12)
export const FEATURES = [
  'Üst trend 1', 'Üst trend 2', 'BTC yönü', 'Kendi trendi',
  'RSI', 'StochRSI', 'MACD', 'EMA50', 'EMA200', 'Supertrend', 'OBV', 'CCI', 'CMF', 'EWO',
  'Momentum', 'VWAP', 'Hacim', 'Ichimoku', 'QQE MOD', 'DynaRange',
  'Çekirdek onay', 'WT açıklığı', 'Hacim gücü', 'Alıcı oranı',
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
    'Çekirdek onay': r.core === 4 ? 1 : r.core <= 2 ? -1 : 0,
    'WT açıklığı': r.gap >= 3 ? 1 : r.gap < 1 ? -1 : 0,
    'Hacim gücü': r.vol >= 1.5 ? 1 : r.vol < 0.8 ? -1 : 0,
    'Alıcı oranı': r.takerD >= 0.55 ? 1 : r.takerD < 0.45 ? -1 : 0,
  };
  for (const k of FEATURES) if (!(k in out)) out[k] = v(k);
  return out;
}

// Ağırlıklar (toplam 100): tools/skor-agirlik.mjs geçmiş testten üretir
import fs from 'node:fs';
export const SKOR_AGIRLIK = JSON.parse(fs.readFileSync(new URL('./skor-agirlik.json', import.meta.url), 'utf8'));
