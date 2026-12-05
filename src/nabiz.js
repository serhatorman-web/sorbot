// 💓 NABIZ KONTROLÜ (komutan her 2 dakikada çalıştırır): tarama işi her dakika state/health.json'a "lastLoop" yazar.
// İş "çalışıyor" görünüp 13 dk'dır nabız yoksa takılmıştır → iptal et, yeniden başlat, haber ver.
// (02.12 16:17 TR: iş 35 dk takılı kaldı, 15 dk'lık kontrol geç yakaladı, BTC 16:15 sinyali kaçtı.)
import { send } from './telegram.js';
import { loadJson } from './symbols.js';

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
// 13 dk (06.12): tam tarama (index.js) 10 dk'ya kadar sürebilir (timeout 600) ve nabzı ancak bitince yazılır. 9 dk'da iş uzun bir
// taramanın ortasında iptal ediliyordu: gönderilen sinyaller kayda geçmeden iş kapanıyor, yeni iş aynı mumu TEKRAR gönderiyordu
// (06.12 01:47 ve 01:54 TR: BTC ve ETH 15dk SHORT iki kez). Takılan tarama zaten 10 dk'da kendi kendine kesilir.
const STALE = 13 * 60e3;

async function gh(p, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo}${p}`, {
    signal: AbortSignal.timeout(20000), ...opts,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'sorbot-nabiz' },
  });
  if (!res.ok && res.status !== 202 && res.status !== 204) throw new Error(`GitHub API ${p} HTTP ${res.status}`);
  return res.status === 202 || res.status === 204 ? null : res.json();
}

async function main() {
  if (!repo || !token) return console.log('nabız: GitHub bilgisi yok, atlandı');
  const yas = (hb) => Date.now() - Date.parse(hb?.lastLoop || hb?.lastScan || 0);
  let age = yas(loadJson('health.json', {}));
  if (age < STALE) return console.log(`nabız: ✅ ${Math.round(age / 1000)} sn önce`);
  // Yerel kopya eski olabilir (komutanın git pull'u başarısız olunca): 05.12 19:44'te sağlam çalışan tarayıcı bu yüzden iptal edildi,
  // yeniden başlarken 19:45 mumu (BTC 15dk AL) kaçtı. İptalden önce nabız GitHub'daki güncel dosyadan tekrar okunur.
  try {
    const c = await gh(`/contents/state/health.json?ref=main&t=${Date.now()}`);
    age = Math.min(age, yas(JSON.parse(Buffer.from(c.content, 'base64').toString('utf8'))));
  } catch (e) { if (age < 30 * 60e3) return console.log(`nabız: güncel nabız okunamadı (${e.message}), iptal edilmedi`); }
  if (age < STALE) return console.log(`nabız: ✅ ${Math.round(age / 1000)} sn önce (GitHub'daki güncel kayıt)`);
  const runs = (await gh('/actions/workflows/sorbot.yml/runs?per_page=10')).workflow_runs || [];
  const active = runs.find((r) => r.status === 'in_progress');
  if (!active) return console.log('nabız: çalışan iş yok (bekçi/komutan başlatır)');
  // İşin kendi adımları başlayalı en az 10 dk olmalı (yeni başlayan iş henüz nabız yazmamış olabilir)
  const jobs = (await gh(`/actions/runs/${active.id}/jobs`)).jobs || [];
  const started = Date.parse(jobs[0]?.started_at || active.run_started_at);
  if (Date.now() - started < 10 * 60e3) return console.log('nabız: iş yeni başladı, bekleniyor');
  console.log(`nabız: ❌ ${Math.round(age / 60e3)} dk'dır yok → iş #${active.run_number} yeniden başlatılıyor`);
  await gh(`/actions/runs/${active.id}/cancel`, { method: 'POST' }).catch((e) => console.log(`iptal edilemedi: ${e.message}`));
  await gh('/actions/workflows/sorbot.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { otomatik: 'true' } }) });
  await send(`🫀 <b>KOMUTAN</b>\n⚠️ Tarama işi ${Math.round(age / 60e3)} dk'dır yanıt vermiyordu → iptal edilip yeniden başlatıldı. Senin bir şey yapmana gerek yok.`).catch(() => {});
}
main().catch((e) => console.log(`nabız hatası: ${e.message}`));
