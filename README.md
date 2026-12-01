# SORBOT — Binance Vadeli Telegram Sinyal Botu

TradingView'daki **SORBOT** listenizdeki Binance USDⓈ-M vadeli sembolleri 7/24 tarar,
**15dk**, **1sa** ve **4sa** giriş sinyallerini ve hareket başlarken **erken pump/dump giriş sinyallerini** Telegram botunuza gönderir. GitHub Actions üzerinde
ücretsiz çalışır, ek paket gerektirmez (sadece Node.js).

## Sinyal içeriği
- **Güven skoru (0-100)**, LONG/SHORT, giriş, **TP1/TP2/TP3**, **stop**, R:R, önerilen maks. kaldıraç
- **Hacim**: 24s USDT hacmi, mum hacmi/ortalama, taker alım oranı
- **Vadeli verileri**: funding oranı, açık pozisyon (OI) ve değişimi, Long/Short hesap oranı
- **Trend tablosu**: 15dk · 1sa · 4sa · 1gün (Yükseliş / Düşüş / Yatay)
- İşlemin **trend yönünde** olup olmadığı ve **üst trend** uyumu (15dk → 1sa+4sa, 1sa → 4sa+1gün)
- **İndikatör AL/SAT tablosu**: RSI, StochRSI, MACD, EMA50/200, MA50/200, Supertrend, OBV, CCI,
  CMF, EWO (Elliott Wave Osc.), Momentum, VWAP, Hacim, Ichimoku bulutu, WaveTrend [WT], QQE MOD, DynaRange,
  Fiyat/MA (fiyatın MA50, EMA50, EMA200, MA200 üstünde mi), BTC trendi
- Sinyali tetikleyen olay ve TradingView grafik linki

## Sinyal nasıl üretilir?
1. Her 15 dk'da tüm semboller için 15dk/1sa/4sa/1gün mumları çekilir, indikatörler hesaplanır.
2. Son kapanmış mumda **taze bir tetik** aranır: Supertrend dönüşü, MACD kesişimi, EMA9/21 kesişimi,
   StochRSI dip/tepe dönüşü hacimli VWAP kırılımı, Ichimoku bulut kırılımı, WaveTrend dip/tepe kesişimi
   veya QQE MOD renk dönüşü (mavi/pembe). Tetik yoksa sinyal yok.
3. Yön, 17 indikatörün çoğunluğuna göre belirlenir. Üst trendlerden biri ters ise sinyal elenir.
4. Puan: indikatör uyumu 35 · giriş TF trendi 10 · üst trendler 30 · hacim 5 · BTC 5 · taker akışı 5 ·
   funding 5 · OI 5. RSI aşırı bölgede ise −10.
5. Stop: son 10 mumun dip/tepesi (1–2.5 ATR arasında sınırlı). TP'ler 1R / 2R / 3R.
   Stop mesafesi %5'ten büyükse (aşırı volatil) sinyal gönderilmez.
6. Aynı sembol/yön/zaman dilimi için 8 mum boyunca tekrar sinyal gelmez (`state/sent.json`).
7. Gruplar ayrı değerlendirilir: Kripto → BTC trendi, Nasdaq → QQQ trendi (SQQQ/SOXS/UVXY için ters),
   Emtia → kıyas yok (nötr). Sinyal sayısında sınır yok (`MAX_SIGNALS_PER_RUN`=0); istenirse kanal başına sınır konabilir.
   Hacim eşiği: kripto 5M$, Nasdaq/Emtia 500K$ (24s). Tüm gruplar 7/24 taranır (hafta sonu dahil).
8. Ani hareketler: ortalamanın 2 katı hacimle 20 mumun zirvesi/dibi kırılırsa "Hacimli kırılım" tetiği.
9. **Supertrend AL/SAT** (15dk/1sa): dönüş öncelikli tetiktir, yön dönüş yönüdür, baraj `ST_MIN_SCORE` (65).
   Mesajda "🔔 SUPERTREND AL/SAT" başlığı çıkar. Üst trend tersse yine elenir (`STRICT_TREND`).
10. **Çoklu onay** (15dk/1sa/4sa): RSI (kendi ortalamasını kesme), StochRSI, MACD, DynaRange, QQE MOD ve WaveTrend'den
    en az 4'ü son 3 mumda aynı yöne döner, son mumda hepsi o yöne bakar, mum hacimli ve yön yönündedir. Supertrend
    şartı yoktur (Supertrend al-sat'ı geç verir). Öncelikli tetiktir; normalde 75 barajı ve üst trend filtresi
    uygulanır. **Güçlü onayda** (≥5/6) trend dönüşünün başını yakalamak için baraj `CONF_MIN_SCORE` (55) ve üst
    trendlerden biri ters olsa da sinyal gider (ör. ETH 01.12 05:00); mesajda "🔄 Trend dönüşü denemesi" uyarısı çıkar ve
    kaldıraç yarıya iner. **Sinyal onay 4/4da** (WaveTrend yuvarlağı + RSI + StochRSI + MACD birlikte; QQE MOD ve DynaRange
    genelde sonradan gelir, beklenmez, mesajda "arkadan gelen onaylar" olarak gösterilir)
    trend ve puan filtresi yoktur (ör. ETH 30.11 23:30, tüm trendler düşüşteyken). Aynı coinde ters yönlü diğer sinyaller
    o taramada gönderilmez. Mesajda "🎯 ÇOKLU ONAY AL/SAT" başlığı çıkar. Test: `node tools/onay-test.mjs 15m`.
    DynaRange = EMA10(ohlc4) − EMA18(ohlc4) (kullanıcının TradingView göstergesi).

## WaveTrend yuvarlak kuralı
WaveTrend (LazyBear WT_CROSS_LB, 10/21) **yeşil yuvarlak = LONG, kırmızı yuvarlak = SHORT**. Tüm sinyallerde son yuvarlak
sinyal yönünde olmalı (yeşil yuvarlaktan sonra SHORT, kırmızıdan sonra LONG gönderilmez). Pump/dump sinyallerinde 5dk
yuvarlağa bakılır. Her mesajda "🟢 WaveTrend yeşil yuvarlak (LONG) · 2 mum önce" satırı çıkar. Kapatmak için `WT_FILTER=false`.
Yuvarlak tek başına da tetiktir (aşırı bölgede "dip/tepe dönüşü" olarak yazılır). Çoklu onayda WaveTrend, yuvarlak son
6 mum içinde çıktıysa onay sayılır: önce yuvarlak, ardından diğer 5 göstergenin onayı (ETH 01.12 05:00, GRAM 11:30).

## Zamanında sinyal: 5dk sinyal onay, hacim/mum şartı yok, 1dk hacim patlaması
- **Mum içi erken uyarı**: 15dk/1sa/4sa sinyal onay 4/4 mum KAPANMADAN oluştuğu dakika "⚡ ERKEN UYARI" olarak gider
  (her dakika kontrol; `LIVE_SIGNALS=false` ile kapanır). Aynı mum kapanınca tekrar gönderilmez.
- **5dk sinyal onay 4/4** (varsayılan KAPALI, gürültülü; `FIVE_MIN_SIGNALS=true` ile açılır): her 5dk mum kapanışında (fast.js) WaveTrend yuvarlak + RSI + StochRSI + MACD birlikte dönerse sinyal
  gider (ör. DUSK 15:50, PEPE 16:05 — pump/dump başlamadan önce). Kapatmak için `FIVE_MIN_SIGNALS=false`.
- Sinyal onayında **hacim ve mum rengi şartı yok** (BTC 15dk 14:45 onayı 0.6x hacimle elenmişti). Geri açmak için
  `CONFLUENCE_VOL=1.2`, `CONFLUENCE_CANDLE=true`.
- **1dk hacim patlaması** (sadece kripto): 1dk hacim son 30 dk ortalamasının ≥20 katı, hareket ≥%0.3, alıcı/satıcı ≥%65,
  1 saatlik zirve/dip kırılımı → pump/dump sinyali hareketin ilk dakikasında (DUSK: 15:59 yerine 15:57). `BURST_1M=false` ile kapanır.
- Uyarı: 5dk sinyal onayı çok sık oluşur (01.12 15:00-16:45 arası kriptoda 173 kez); test: `node tools/onay5-test.mjs`.

## Erken Pump / Dump sinyalleri (hareket başlarken giriş)
`src/fast.js` **her dakika** 5dk mumları (açık mum dahil) tarar. Hepsi birlikte sağlanırsa "🚀 PUMP BAŞLIYOR · LONG" /
"💣 DUMP BAŞLIYOR · SHORT" sinyali hemen giriş planıyla gönderilir:
- Son ≤10 dk'da fiyat hareketi, sembolün kendi oynaklığının (5dk ATR) ≥ 2.5 katı ve en az grup yüzdesi kadar
  (sakin coinlerde küçük ama anormal hareket de yakalanır, ör. GRAM 11:30 +%0.72)
- Hacim önceki 20 mum ortalamasının ≥ N katı, piyasa emirlerinin ≥ taker oranı hareket yönünde
- Son 2 saatin zirvesi (pump) / dibi (dump) kırılmış
- Hareket taze: son ~70 dk'da benzer büyüklükte hareket olmamış
- Kriptoda ayrıca 5dk çoklu onay: 6 göstergeden en az 4'ü aynı yöne dönmüş (Nasdaq/Emtia'da sadece mesajda gösterilir)

| Grup | Hareket | En az % | Hacim | Taker | Stop aralığı |
|---|---|---|---|---|---|
| Kripto | ≥ 2.5 ATR | %0.7 | ≥ 3x | %70 | %0.4–4 |
| Nasdaq | ≥ 2.5 ATR | %0.5 | ≥ 3x | %60 | %0.3–3 |
| Emtia | ≥ 2.5 ATR | %0.4 | ≥ 4x | %60 | %0.2–2 |

Stop kırılan seviyenin hemen ötesinde, TP'ler 1R/2R/3R. Aynı sembol/yön için 60 dk tekrar gelmez.
Eşikler `IGN_ATR_KRIPTO`, `IGN_MINPCT_KRIPTO`, `IGN_VOL_KRIPTO`, `IGN_TAKER_KRIPTO` (NASDAQ/EMTIA için de aynı) ile değişir,
kapatmak için `PUMP_ALERTS=false`.
Geriye dönük test: `node tools/erken-pump-test.mjs` (son ~5 günün 5dk verisi).

## Zamanlama
Workflow ~5 sa 50 dk açık kalan bir döngü çalıştırır: her dakika erken pump/dump taraması, her 15dk mum
kapanışından 4 sn sonra tam sinyal taraması (1sa/4sa kapanışları da buna denk gelir). `*/30` cron'u
yalnızca işi yeniden başlatır; çalışan iş bitince sıradaki hemen devralır.

## Sadece çekirdek onaylı sinyaller (CORE_ONLY)
Varsayılan olarak 15dk/1sa/4sa sinyalleri **sadece sinyal onay 4/4** olduğunda gider: WaveTrend yeşil/kırmızı yuvarlak
+ RSI + StochRSI + MACD son 3 mumda birlikte AL/SAT vermiş, mum yön yönünde ve hacimli. Tek başına MACD kesişimi,
EMA9/21, VWAP, Supertrend vb. tetikler sinyal üretmez (ör. ZEC 01.12 14:00 geç MACD kesişimi artık gelmez).
Aynı coin/zaman dilimi/yön için 4 mum tekrar gelmez (`COOLDOWN_BARS`). Eski davranış için `CORE_ONLY=false`.

## Sinyal butonları
Her sinyalin altında üç buton var (sadece bağlantı açarlar, bot hiçbir emir göndermez):
- **📈 Grafiği aç**: TradingView (Türkçe) sinyalin zaman diliminde
- **🤖 Claude'a sor**: claude.ai'da sinyalin tüm bilgisiyle hazır bir soru açar (giriş/stop/TP, çekirdek onay olayları ve saatleri,
  QQE MOD/DynaRange durumu, trend, göstergeler, hacim). Gönder'e basınca Claude GİR / BEKLE / GİRME diye değerlendirir.
- **💹 Binance'te işleme gir**: Binance vadeli işlem ekranını o sembolde açar; emri kullanıcı kendisi girer.

## 🛡️ Komutan (kontrol sistemi)
`.github/workflows/komutan.yml` her 15 dakikada `src/commander.js`'i çalıştırır:
- **Sağlık:** tarama işi çalışıyor mu / 6 saati aşıp takıldı mı / hata ile bitti mi, son tam tarama ne zaman (state/health.json),
  Binance verisi geliyor mu, 4 Telegram kanalına erişilebiliyor mu. Sorun varsa ana sohbete "🛡️ KOMUTAN UYARISI" gönderir
  (aynı sorun için en fazla 2 saatte bir). Tarama işi hiç çalışmıyorsa **kendisi yeniden başlatır**.
- **Sinyal takibi:** gönderilen her sinyal (state/signals.json) için TP1/TP2/TP3/stop durumunu izler; olunca sinyal mesajının
  **altına cevap** yazar ("✅ TP1 vuruldu · stopu girişe çek", "🛑 Stop oldu" ...). Takip süresi: 5dk 12 sa, 15dk 24 sa, 1sa 3 gün, 4sa 7 gün.
- **Günlük rapor:** her gece 00:00'da (TR) son 24 saatin sinyal sayısı, TP/stop dağılımı, TP1'e ulaşma oranı, ortalama R ve
  sistem durumu ana sohbete gelir. Actions'tan "SORBOT Komutan" → Run workflow ile istendiği an rapor alınır.

## Kurulum
1. Bu klasördeki dosyaları GitHub reponuza yükleyin (`.github/workflows/sorbot.yml` dahil).
2. Telegram'da @BotFather ile oluşturduğunuz botun **token**'ını alın.
   Bota (veya botu eklediğiniz gruba/kanala) bir mesaj atın, sonra
   `https://api.telegram.org/bot<TOKEN>/getUpdates` adresinden **chat id**'yi bulun.
3. Repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
4. **Actions** sekmesinden "SORBOT Sinyal Tarayıcı" → **Run workflow** ile ilk çalıştırmayı yapın.
   Sonrasında her 15 dakikada otomatik çalışır.

## Ayarlar (Settings → Variables, isteğe bağlı)
| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `MIN_SCORE` | 75 | Gönderilecek en düşük güven skoru |
| `MAX_SIGNALS_PER_RUN` | 0 | Kanal başına taramada en fazla sinyal (0 = sınırsız) |
| `SYMBOL_GROUPS` | KRIPTO,NASDAQ,EMTIA | `symbols.txt` içindeki gruplar |
| `ENTRY_TIMEFRAMES` | 15m,1h,4h | Giriş zaman dilimleri |
| `STRICT_TREND` | true | Üst trend tersse sinyali ele |
| `TP_R` | 1,2,3 | TP'lerin risk katları |
| `MAX_LEVERAGE` | 20 | Kaldıraç önerisi üst sınırı |
| `COOLDOWN_BARS` | 4 | Tekrar sinyal için beklenecek mum |

Diğerleri (`MAX_STOP_PCT`, `MIN_QUOTE_VOLUME_24H`, `SL_ATR_MIN/MAX`, `MAX_MARGIN_LOSS_PCT`) `src/config.js` içinde.
Sembol eklemek/çıkarmak için `symbols.txt` dosyasını düzenleyin.

## Yerelde test
```
node src/index.js --dry
```
Token yoksa veya `--dry` verilirse mesajlar Telegram yerine konsola yazılır.

## Binance erişim sorunu (HTTP 451)
Binance, ABD konumlu sunuculardan API erişimini engelleyebilir; GitHub'ın barındırdığı
çalıştırıcılar ABD'dedir. Bu durumda bot Telegram'a bir kez uyarı gönderir. Çözümler:
- **Proxy**: ABD dışı bir HTTP(S) proxy adresini `BINANCE_PROXY` secret'ı olarak ekleyin
  (ör. `http://kullanici:sifre@host:port`). Workflow bunu otomatik kullanır.
- **Self-hosted runner**: Workflow'u Türkiye/AB'deki bir VPS'te çalıştırın
  (`runs-on: self-hosted`).

## Notlar
- GitHub zamanlanmış görevleri yoğunlukta birkaç dakika gecikebilir; bot son 2 kapanmış mumdaki
  tetikleri kontrol eder ve fiyat tetikten 1 ATR'den fazla kaçtıysa sinyali atlar.
- 60 gün boyunca repoda hiçbir aktivite olmazsa GitHub zamanlanmış görevleri durdurabilir.
- **Bu bot yatırım tavsiyesi vermez.** Kaldıraçlı işlemler yüksek risk içerir; kendi risk yönetiminizi uygulayın.

## Kanallar
| Sinyal | Kanal | Değiştirmek için (secret/variable) |
|---|---|---|
| BTCUSDT, ETHUSDT | SORBOT BTC-ETH | `TELEGRAM_CHAT_BTCETH` |
| Diğer kripto | SORBOT Kripto | `TELEGRAM_CHAT_KRIPTO` |
| Nasdaq | SORBOT Nasdaq | `TELEGRAM_CHAT_NASDAQ` |
| Emtia | SORBOT Emtia | `TELEGRAM_CHAT_EMTIA` |

Tarama özeti ve hata uyarıları `TELEGRAM_CHAT_ID`'ye gider. Elle "Run workflow" yapınca özette her kanalın
erişim durumu (✅ kanal adı / ❌) görünür. Aynı kanala mesajlar 3 sn arayla gider (Telegram hız sınırı).
