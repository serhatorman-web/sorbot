// 💓 NABIZ KONTROLÜ (komutan her 2 dakikada çalıştırır): tarama işi her dakika state/health.json'a "lastLoop" yazar.
// İş "çalışıyor" görünüp 9 dk'dır nabız yoksa takılmıştır → iptal et, yeniden başlat, haber ver.
// (02.12 16:17 TR: iş 35 dk takılı kaldı, 15 dk'lık kontrol geç yakaladı, BTC 16:15 sinyali kaçtı.)
import { send } from './telegram.js';
import { loadJson } from './symbols.js';

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const STALE = 9 * 60e3;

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
  const hb = loadJson('health.json', {});
  const last = Date.parse(hb.lastLoop || hb.lastScan || 0);
  const age = Date.now() - last;
  if (age < STALE) return console.log(`nabız: ✅ ${Math.round(age / 1000)} sn önce`);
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
