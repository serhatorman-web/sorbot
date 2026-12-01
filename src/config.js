// Tüm ayarlar ortam değişkenlerinden okunur (GitHub: Settings → Secrets and variables → Actions).
const env = process.env;
const num = (k, d) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : d);
const list = (k, d) => (env[k] ? env[k] : d).split(',').map((s) => s.trim()).filter(Boolean);
const bool = (k, d) => (env[k] ? ['1', 'true', 'yes', 'evet'].includes(env[k].toLowerCase()) : d);

export const config = {
  telegramToken: env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: env.TELEGRAM_CHAT_ID || '', // özet ve hata uyarıları buraya
  // Sinyal kanalları (bot her kanalda yönetici). Bot API kanal kimliği: -100 + kanal no.
  channels: {
    BTCETH: env.TELEGRAM_CHAT_BTCETH || '-1005750386742', // SORBOT BTC-ETH
    KRIPTO: env.TELEGRAM_CHAT_KRIPTO || '-1005602567721', // SORBOT Kripto
    NASDAQ: env.TELEGRAM_CHAT_NASDAQ || '-1005780435640', // SORBOT Nasdaq
    EMTIA: env.TELEGRAM_CHAT_EMTIA || '-1005977705189', // SORBOT Emtia
  },
  dryRun: process.argv.includes('--dry') || bool('DRY_RUN', false),

  // Binance USDⓈ-M uç noktaları (sırayla denenir). fapi.binance.com GitHub (ABD) sunucularını 451 ile engelliyor,
  // www.binance.com aynı /fapi ve /futures/data uçlarını oradan da sunuyor.
  binanceBases: list('BINANCE_FAPI_BASES', 'https://www.binance.com,https://fapi.binance.com'),

  symbolGroups: list('SYMBOL_GROUPS', 'KRIPTO,NASDAQ,EMTIA').map((s) => s.toUpperCase()),
  entryTimeframes: list('ENTRY_TIMEFRAMES', '15m,1h,4h'),

  // Pump / Dump alarmı (15dk mumlar): bu eşikler aşılırsa trend/puan filtresi olmadan alarm gönderilir
  pumpAlerts: bool('PUMP_ALERTS', true),
  // Grup başına: tek 15dk mumda en az % hareket (1 saatte bunun 2 katı) ve ortalama hacmin en az kaç katı.
  // Son 5 günlük veride günde ~11 kripto, ~7 Nasdaq, ~1 emtia alarmı verecek şekilde ayarlandı.
  pump: {
    KRIPTO: { pct: num('PUMP_PCT_KRIPTO', 5), vol: num('PUMP_VOL_KRIPTO', 4) },
    NASDAQ: { pct: num('PUMP_PCT_NASDAQ', 3), vol: num('PUMP_VOL_NASDAQ', 5) },
    EMTIA: { pct: num('PUMP_PCT_EMTIA', 1.5), vol: num('PUMP_VOL_EMTIA', 3) },
  },
  pumpCooldownMin: num('PUMP_COOLDOWN_MIN', 60), // aynı sembol/yön için tekrar alarm aralığı

  minScore: num('MIN_SCORE', 75), // bu puanın altındaki sinyaller gönderilmez
  stMinScore: num('ST_MIN_SCORE', 65), // Supertrend AL/SAT dönüşü sinyalleri için baraj
  maxSignalsPerRun: num('MAX_SIGNALS_PER_RUN', 5),
  strictTrend: bool('STRICT_TREND', true), // üst trendlerden biri ters ise sinyal yok
  cooldownBars: num('COOLDOWN_BARS', 8), // aynı yön/zaman diliminde tekrar sinyal için beklenecek mum sayısı
  triggerLookback: num('TRIGGER_LOOKBACK', 2), // tetik son kaç kapanmış mumda aranır (cron gecikmesine karşı)

  tpR: list('TP_R', '1,2,3').map(Number), // TP'ler risk (R) katı olarak
  slAtrMin: num('SL_ATR_MIN', 1.0),
  slAtrMax: num('SL_ATR_MAX', 2.5),
  maxStopPct: num('MAX_STOP_PCT', 5), // stop mesafesi bundan büyükse (aşırı volatil) sinyal yok
  maxMarginLossPct: num('MAX_MARGIN_LOSS_PCT', 30), // stopta teminatın en fazla %'si kaybedilsin → kaldıraç önerisi
  maxLeverage: num('MAX_LEVERAGE', 20),
  minQuoteVolume24h: num('MIN_QUOTE_VOLUME_24H', 5_000_000), // kripto: 24s USDT hacmi bunun altındaysa atla
  minQuoteVolume24hTradfi: num('MIN_QUOTE_VOLUME_24H_TRADFI', 500_000), // Nasdaq/Emtia için (hafta sonu/borsa kapalıyken de taransın)
  breakoutVolMult: num('BREAKOUT_VOL_MULT', 2), // hacimli kırılım tetiği: ortalama hacmin kaç katı
  breakoutLookback: num('BREAKOUT_LOOKBACK', 20), // kaç mumluk zirve/dip kırılımı

  concurrency: num('CONCURRENCY', 10),
  klineLimit: 499,
  timezone: env.TZ_DISPLAY || 'Europe/Istanbul',
};

export const TF_MS = { '15m': 15 * 60e3, '1h': 60 * 60e3, '4h': 4 * 60 * 60e3, '1d': 24 * 60 * 60e3 };
export const TF_LABEL = { '15m': '15dk', '1h': '1sa', '4h': '4sa', '1d': '1gün' };
// Her giriş zaman dilimi için bakılacak üst trendler
export const UPPER_TF = { '15m': ['1h', '4h'], '1h': ['4h', '1d'], '4h': ['1d'] };
export const TREND_TFS = ['15m', '1h', '4h', '1d'];

// Her grup için kıyas (piyasa yönü) sembolü. null → kıyas yok (nötr puan).
export const GROUP_BENCHMARK = { KRIPTO: { symbol: 'BTCUSDT', name: 'BTC' }, NASDAQ: { symbol: 'QQQUSDT', name: 'QQQ' }, EMTIA: null };
// Kıyas endeksinin tersine hareket eden enstrümanlar (ters ETF / volatilite)
export const INVERSE_SYMBOLS = new Set(['SQQQUSDT', 'SOXSUSDT', 'UVXYUSDT']);
// Sinyal başlığında sembolün yanında gösterilen Türkçe ad
export const SYMBOL_NAMES = {
  XAUUSDT: 'ALTIN',
  XAGUSDT: 'GÜMÜŞ',
  XPTUSDT: 'PLATİN',
  XPDUSDT: 'PALADYUM',
  BZUSDT: 'BRENT PETROL',
  CLUSDT: 'WTI HAM PETROL (BATI TEKSAS)', // WTI = West Texas Intermediate
  NATGASUSDT: 'DOĞALGAZ',
  COPPERUSDT: 'BAKIR',
};
export const GROUP_LABEL ={ KRIPTO: 'Kripto', NASDAQ: 'Nasdaq', EMTIA: 'Emtia' };
