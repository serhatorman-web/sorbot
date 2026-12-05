import { config } from './config.js';

export class GeoBlockedError extends Error {}

let activeBase = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function get(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const bases = activeBase ? [activeBase, ...config.binanceBases.filter((b) => b !== activeBase)] : config.binanceBases;
  let lastErr;
  let geo = 0;
  for (const base of bases) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`${base}${path}${qs ? `?${qs}` : ''}`, {
          signal: AbortSignal.timeout(15000),
          headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) sorbot', accept: 'application/json' },
        });
        if (res.status === 451 || res.status === 403) { geo++; lastErr = new Error(`${base} HTTP ${res.status}`); break; }
        if (res.status === 429 || res.status === 418 || res.status >= 500) {
          lastErr = new Error(`${base}${path} HTTP ${res.status}`);
          await sleep(1000 * (attempt + 1) * (res.status === 429 ? 5 : 1));
          continue;
        }
        const body = await res.text();
        if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${body.slice(0, 200)}`);
        let data;
        try {
          data = JSON.parse(body);
        } catch {
          // Boş/bozuk cevap: diğer adresi dene
          lastErr = new Error(`${base}${path} HTTP ${res.status} geçersiz cevap (${body.length} bayt): ${body.slice(0, 120)}`);
          console.log('⚠️ ' + lastErr.message);
          await sleep(500 * (attempt + 1));
          continue;
        }
        activeBase = base;
        return data;
      } catch (e) {
        lastErr = e;
        if (String(e.message).includes('HTTP 4')) throw e; // 400 vb. → tekrar deneme anlamsız
        await sleep(500 * (attempt + 1));
      }
    }
  }
  if (geo === bases.length) throw new GeoBlockedError('Binance bu sunucunun konumundan erişimi engelliyor (HTTP 451/403).');
  throw lastErr;
}

export async function exchangeInfo() {
  const info = await get('/fapi/v1/exchangeInfo');
  const map = new Map();
  for (const s of info.symbols) {
    if (s.status !== 'TRADING' || s.quoteAsset !== 'USDT') continue;
    const pf = s.filters.find((f) => f.filterType === 'PRICE_FILTER');
    map.set(s.symbol, { tickSize: pf ? Number(pf.tickSize) : 0, contractType: s.contractType });
  }
  return map;
}

export async function tickers24h() {
  const arr = await get('/fapi/v1/ticker/24hr');
  return new Map(arr.map((t) => [t.symbol, { quoteVolume: Number(t.quoteVolume), changePct: Number(t.priceChangePercent), last: Number(t.lastPrice) }]));
}

// Mumlar: kapanmış mumlar + anlık fiyat (açık mumun son fiyatı)
// keepOpen: açık (henüz kapanmamış) mumu da dizinin sonunda tut (erken pump tespiti için)
export async function klines(symbol, interval, limit = config.klineLimit, keepOpen = false) {
  const raw = await get('/fapi/v1/klines', { symbol, interval, limit });
  const now = Date.now();
  const live = raw.length && raw[raw.length - 1][6] > now ? raw[raw.length - 1] : null;
  const closed = live && !keepOpen ? raw.slice(0, -1) : raw;
  const k = { t: [], o: [], h: [], l: [], c: [], v: [], qv: [], tbv: [] };
  for (const r of closed) {
    k.t.push(r[0]); k.o.push(+r[1]); k.h.push(+r[2]); k.l.push(+r[3]); k.c.push(+r[4]);
    k.v.push(+r[5]); k.qv.push(+r[7]); k.tbv.push(+r[9]);
  }
  k.livePrice = live ? +live[4] : k.c[k.c.length - 1];
  return k;
}

// Vadeli piyasaya özgü veriler (hata olursa null döner, sinyal yine de üretilir)
export async function futuresExtras(symbol, period) {
  const safe = (p) => p.catch(() => null);
  const [prem, oi, ls] = await Promise.all([
    safe(get('/fapi/v1/premiumIndex', { symbol })),
    safe(get('/futures/data/openInterestHist', { symbol, period, limit: 5 })),
    safe(get('/futures/data/globalLongShortAccountRatio', { symbol, period, limit: 1 })),
  ]);
  const out = { funding: null, oiValue: null, oiChangePct: null, longShort: null };
  if (prem) out.funding = Number(prem.lastFundingRate);
  if (Array.isArray(oi) && oi.length >= 2) {
    const a = Number(oi[0].sumOpenInterestValue);
    const b = Number(oi[oi.length - 1].sumOpenInterestValue);
    out.oiValue = b;
    out.oiChangePct = a > 0 ? ((b - a) / a) * 100 : null;
  }
  if (Array.isArray(ls) && ls.length) out.longShort = Number(ls[0].longShortRatio);
  return out;
}

export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await fn(items[idx], idx); } catch (e) { out[idx] = { error: e }; }
    }
  }));
  return out;
}
