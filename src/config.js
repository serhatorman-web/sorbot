// Tüm ayarlar ortam değişkenlerinden okunur (GitHub: Settings → Secrets and variables → Actions).
const env = process.env;
const num = (k, d) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : d);
const list = (k, d) => (env[k] ? env[k] : d).split(',').map((s) => s.trim()).filter(Boolean);
const bool = (k, d) => (env[k] ? ['1', 'true', 'yes', 'evet'].includes(env[k].toLowerCase()) : d);

export const config = {
  telegramToken: env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: env.TELEGRAM_CHAT_ID || '', // özet ve hata uyarıları buraya
  // Sinyal kanalları (bot her kanalda yönetici). Bot API kanal kimliği: -100 + kanal no.
  // 02.12 kanal düzeni (kullanıcı): BTC/ETH → kendi kanalı (15dk/1sa/4sa) · diğer 1sa ve 4sa → "SORBOT 1sa-4sa Sinyal"
  // · diğer 15dk (ve 5dk pump/dump) → "SORBOT 15dk Sinyal". Emtia kanalı kaldırıldı.
  // H1H4 / M15 kimlikleri boşsa bot onları adından kendisi bulur (channels.js) ve state/sent.json'a kaydeder.
  channels: {
    BTCETH: env.TELEGRAM_CHAT_BTCETH || '-1005750386742', // SORBOT BTC-ETH 15dk (03.12'ye kadar tüm BTC/ETH sinyalleri)
    BE1: env.TELEGRAM_CHAT_BE1 || '-1005747131888', // SORBOT BTC-ETH 1sa (03.12 bot tarafından bulundu)
    BE4: env.TELEGRAM_CHAT_BE4 || '-1006098970261', // SORBOT BTC-ETH 4sa (03.12 bot tarafından bulundu)
    H1H4: env.TELEGRAM_CHAT_H1H4 || '-1005642138940', // SORBOT 1sa Sinyal (eski adı 1sa-4sa; 03.12'den beri sadece 1sa)
    H4: env.TELEGRAM_CHAT_H4 || '-1005618270170', // SORBOT 4sa Sinyal (03.12 bot tarafından bulundu)
    M15: env.TELEGRAM_CHAT_M15 || '-1005683656719', // SORBOT 15dk Sinyal (02.12 10:30 bot tarafından bulundu)
  },
  // Eski Kripto / Nasdaq / Emtia kanalları kullanıcı tarafından kaldırıldı. Yeni kanal bulunamazsa sinyal ana sohbete gider.
  dryRun: process.argv.includes('--dry') || bool('DRY_RUN', false),

  // Binance USDⓈ-M uç noktaları (sırayla denenir). fapi.binance.com GitHub (ABD) sunucularını 451 ile engelliyor,
  // www.binance.com aynı /fapi ve /futures/data uçlarını oradan da sunuyor.
  binanceBases: list('BINANCE_FAPI_BASES', 'https://www.binance.com,https://fapi.binance.com'),

  // Emtia sinyalleri kapalı (02.12, kullanıcı emtia kanalını kaldırdı). Geri açmak için SYMBOL_GROUPS=KRIPTO,NASDAQ,EMTIA
  symbolGroups: list('SYMBOL_GROUPS', 'KRIPTO,NASDAQ').map((s) => s.toUpperCase()),
  entryTimeframes: list('ENTRY_TIMEFRAMES', '15m,1h,4h'),

  // Erken pump/dump (5dk mumlar, her dakika kontrol): hareket BAŞLARKEN giriş sinyali.
  // Koşul: son ≤10 dk'da % hareket + ortalamanın N katı hacim + %60 taker + 2 saatlik zirve/dip kırılımı + taze hareket.
  // Son 5 günün 5dk verisinde test edildi (tools/erken-pump-test.mjs)
  pumpAlerts: bool('PUMP_ALERTS', true),
  pumpCooldownMin: num('PUMP_COOLDOWN_MIN', 60), // aynı sembol/yön için tekrar sinyal aralığı
  ignition: {
    // atrMult: son 10 dk hareketi kaç ATR(5dk) olmalı · minPct: komisyonu karşılayacak en küçük % · vol: hacim katı
    // taker: piyasa emirlerinin en az bu kadarı hareket yönünde olmalı
    // confirm: 5dk'da en az kaç göstergenin (RSI, StochRSI, MACD, DynaRange, QQE MOD, WaveTrend) aynı yöne dönmesi gerekir.
    // Testte kriptoda onay şartı sonucu iyileştirdi (%63→%70 TP1), Nasdaq'ta kötüleştirdi → sadece kriptoda zorunlu.
    KRIPTO: { atrMult: num('IGN_ATR_KRIPTO', 2.5), minPct: num('IGN_MINPCT_KRIPTO', 0.7), vol: num('IGN_VOL_KRIPTO', 3), taker: num('IGN_TAKER_KRIPTO', 0.7), confirm: num('IGN_CONFIRM_KRIPTO', 4), minStop: 0.4, maxStop: 4 },
    NASDAQ: { atrMult: num('IGN_ATR_NASDAQ', 2.5), minPct: num('IGN_MINPCT_NASDAQ', 0.5), vol: num('IGN_VOL_NASDAQ', 3), taker: num('IGN_TAKER_NASDAQ', 0.6), confirm: num('IGN_CONFIRM_NASDAQ', 0), minStop: 0.3, maxStop: 3 },
    EMTIA: { atrMult: num('IGN_ATR_EMTIA', 2.5), minPct: num('IGN_MINPCT_EMTIA', 0.4), vol: num('IGN_VOL_EMTIA', 4), taker: num('IGN_TAKER_EMTIA', 0.6), confirm: num('IGN_CONFIRM_EMTIA', 0), minStop: 0.2, maxStop: 2 },
  },
  // 1dk hacim patlaması (sadece kripto, her dakika): pump/dump'ın ilk dakikasında sinyal
  burst1m: {
    enabled: bool('BURST_1M', true),
    vol: num('BURST_VOL', 20), // 1dk hacmi son 30 dk ortalamasının en az katı
    minPct: num('BURST_MINPCT', 0.3), // 1dk mum hareketi en az %
    taker: num('BURST_TAKER', 0.65),
  },
  ignitionRangeBars: 24, // 24 × 5dk = 2 saatlik zirve/dip

  minScore: num('MIN_SCORE', 75), // bu puanın altındaki sinyaller gönderilmez
  stMinScore: num('ST_MIN_SCORE', 65), // Supertrend AL/SAT dönüşü sinyalleri için baraj
  coreOnly: bool('CORE_ONLY', true), // sadece çekirdek 4/4 onaylı (WaveTrend + RSI + StochRSI + MACD) sinyaller
  wtFilter: bool('WT_FILTER', false), // WaveTrend kullanılmaz (kullanıcı 05.12)
  // Zayıf yuvarlak eleme: kesişim mumunda WT1 ile WT2 arası en az bu kadar açılmış olmalı (0 = kapalı).
  // ETH 01.12 16:00 LONG'da açıklık 1 puandı → stop. Testte (tools/yanlis-sinyal-test.mjs, 163 sembol) 15dk/1sa/4sa'in
  // üçünde de elenen sinyaller ortalamada zarardaydı (−0.086R / −0.021R / −0.044R, komisyon sonrası).
  // Kullanıcı kararı (01.12 22:30): yeşil/kırmızı yuvarlak çıkınca sinyal gelsin, yuvarlağın gücüne göre eleme yok
  // (BTC 21:30 LONG bu filtre yüzünden kaçmıştı). İstenirse WT_MIN_GAP=2 ile geri açılır.
  wtMinGap: num('WT_MIN_GAP', 0),
  // Kullanıcı kararı (01.12 22:40): sinyal yeşil/kırmızı WaveTrend yuvarlağı ÇIKTIĞI ANDA gelir (mum içinde de).
  // RSI/StochRSI/MACD onayı beklenmez, mesajda "onay N/4 · ⏳ … bekleniyor" olarak yazılır.
  // (ZEC 1sa: yuvarlak 20:00, 4/4 ancak 21:00'de → çok geç.) DOT_ONLY=false ile eski 4/4 kuralına dönülür.
  dotOnly: bool('DOT_ONLY', true),
  // ANA SİNYAL (kullanıcı 02.12): 15dk/1sa/4sa'da Supertrend (10,3) AL/SAT dönüşü (mum kapanışı). İşlem planı eskisi gibi:
  // TP1/TP2/TP3 + stop son 10 mumun dibi/tepesi + işlem skoru ≥50. SIGNAL_SOURCE=wt → eski WaveTrend yuvarlak sistemi.
  signalSource: (env.SIGNAL_SOURCE || 'st').toLowerCase(),
  stMainTfs: ['15m', '1h', '4h'],
  // Paralel sinyal sistemleri: st = Supertrend (1.), ssl = SSL Hybrid Advanced (2.). SIGNAL_SYSTEMS=st ile 2. kapatılır
  // Komutanın sinyal altına yazdığı TP/stop sonuç cevapları (kullanıcı 03.12 kapattı). Açmak için RESULT_REPLIES=1
  resultReplies: bool('RESULT_REPLIES', false),
  tflexSens: num('TFLEX_SENS', 4), // TrendFlex hassasiyeti (04.12 kullanıcı: 4 → 3; 05.12 kullanıcı: tekrar 4)
  signalSystems: (env.SIGNAL_SYSTEMS || 'tf,ssl') // 05.12 akşam: TrendFlex + SSL Hybrid (2. ana sinyal, 15dk/1sa/4sa); General AVCI kapatıldı, ajanlar masası SSL sinyallerinde bilgi verir (kullanıcı). Önceki: 'tf,av' · 05.12: TrendFlex + General AVCI (2. ana sinyal). 04.12: sadece TrendFlex (MyTeci Apex ve B-Xtrender kapalı; SIGNAL_SYSTEMS=tf,ax / tf,bx ile açılır) (st,ssl kapalı; SIGNAL_SYSTEMS=tf,st,ssl ile açılır)
    .toLowerCase().split(',').map((x) => x.trim()).filter(Boolean),
  // Mum içinde (kapanmadan) yuvarlak ancak WT1 ile WT2 en az bu kadar açıldıysa gönderilir. Saniyelik "değip geri dönme"
  // kesişimleri grafikte hiç yuvarlak bırakmıyor (NBIS 01.12 22:49: açıklık 0.06, kapanışta yuvarlak yok).
  // Mum KAPANIŞINDA çıkan yuvarlak açıklığa bakılmadan gönderilir.
  // Test (tools/canli-yuvarlak-test.mjs, 40 sembol, 15dk): eşik 1 → kapanışta duran %85 (MSFT 00:33 kayboldu),
  // 2 → %91, 3 → %95, 4 → %99 (yine ort. kapanıştan ~10 dk önce), 5 → %100. 4'e ulaşmayan yuvarlak kapanışta gelir.
  // 02.12: 4 çok geç kaldı (ETH 08:45 kırmızı yuvarlak 08:48'de çıktı, en fazla 2.4 → sinyal 09:01'de; 57 sinyalin 52'si
  // kapanışa kaldı). 2: yuvarlak çıktıktan birkaç dk içinde gelir, saniyelik değmeler (NBIS 0.06, MSFT 1.1) yine elenir.
  liveDotMinGap: num('LIVE_DOT_MIN_GAP', 2),
  // İşlem skoru bunun altındaki sinyaller gönderilmez (kullanıcı 02.12: önce 30, sonra 50 → sinyallerin ~yarısı; 1sa ort +0.09R → +0.17R)
  minTradeScore: num('MIN_TRADE_SCORE', 50),
  confMinScore: num('CONF_MIN_SCORE', 55), // güçlü çoklu onay (≥5/6) için baraj; dönüş başlangıçlarında trend puanı düşük kalır
  confluenceMin: num('CONFLUENCE_MIN', 4), // çoklu onay: 6 göstergeden en az kaçı son 3 mumda aynı yöne dönmeli
  // Sinyal onay mumunda hacim şartı yok (kullanıcının yönteminde hacim yok; ör. BTC 01.12 14:45 15dk onayı 0.6x hacimle
  // elenmişti). İstenirse CONFLUENCE_VOL ile ortalama hacmin katı olarak geri açılabilir.
  confluenceVolMult: num('CONFLUENCE_VOL', 0),
  confluenceCandle: bool('CONFLUENCE_CANDLE', false), // sinyal mumu yön renginde olmalı mı
  fiveMinSignals: bool('FIVE_MIN_SIGNALS', false), // 5dk sinyal onayı (kapalı: çok gürültülü; yerine mum içi erken uyarı var)
  // Mum içi erken uyarı: 15dk/1sa/4sa sinyal onay 4/4, mum KAPANMADAN oluştuğu dakika gönderilir (her dakika kontrol)
  liveSignals: bool('LIVE_SIGNALS', false), // 03.12: kapalı (sadece TrendFlex mum kapanışı)
  maxSignalsPerRun: num('MAX_SIGNALS_PER_RUN', 0), // kanal başına taramada en fazla sinyal; 0 = sınırsız (işlem kaçmasın)
  strictTrend: bool('STRICT_TREND', true), // üst trendlerden biri ters ise sinyal yok
  // Sadece çekirdek onaylı sinyaller gittiği için kısa tutuldu: geri çekilmeden sonra gelen yeni çekirdek onay da gelsin
  // (ör. ZEC 12:00 sinyalinden 6 mum sonra 13:30'da yeni çekirdek onay vardı)
  cooldownBars: num('COOLDOWN_BARS', 4), // aynı yön/zaman diliminde tekrar sinyal için beklenecek mum sayısı
  triggerLookback: num('TRIGGER_LOOKBACK', 2),
  maxSignalAgeMin: num('MAX_SIGNAL_AGE_MIN', 20), // tetik mumu bundan daha önce kapandıysa sinyal gönderilmez (bayat) // tetik son kaç kapanmış mumda aranır (cron gecikmesine karşı)

  tpR: list('TP_R', '1,2,3').map(Number), // TP'ler risk (R) katı olarak
  slAtrMin: num('SL_ATR_MIN', 1.0),
  slAtrMax: num('SL_ATR_MAX', 2.5),
  maxStopPct: num('MAX_STOP_PCT', 5), // stop mesafesi bundan büyükse (aşırı volatil) sinyal yok
  maxMarginLossPct: num('MAX_MARGIN_LOSS_PCT', 30), // stopta teminatın en fazla %'si kaybedilsin → kaldıraç önerisi
  maxLeverage: num('MAX_LEVERAGE', 20),
  minQuoteVolume24h: num('MIN_QUOTE_VOLUME_24H', 0), // 0 = listenin tamamı taranır (kullanıcı 02.12); eskiden 5M altı atlanıyordu
  minQuoteVolume24hTradfi: num('MIN_QUOTE_VOLUME_24H_TRADFI', 0), // Nasdaq/Emtia için (hafta sonu/borsa kapalıyken de taransın)
  breakoutVolMult: num('BREAKOUT_VOL_MULT', 2), // hacimli kırılım tetiği: ortalama hacmin kaç katı
  breakoutLookback: num('BREAKOUT_LOOKBACK', 20), // kaç mumluk zirve/dip kırılımı

  concurrency: num('CONCURRENCY', 10),
  klineLimit: 499,
  timezone: env.TZ_DISPLAY || 'Europe/Istanbul',
};

export const TF_MS = { '5m': 5 * 60e3, '15m': 15 * 60e3, '1h': 60 * 60e3, '4h': 4 * 60 * 60e3, '1d': 24 * 60 * 60e3 };
export const TF_LABEL = { '5m': '5dk', '15m': '15dk', '1h': '1sa', '4h': '4sa', '1d': '1gün' };
// Her giriş zaman dilimi için bakılacak üst trendler
export const UPPER_TF = { '5m': ['15m', '1h'], '15m': ['1h', '4h'], '1h': ['4h', '1d'], '4h': ['1d'] };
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
