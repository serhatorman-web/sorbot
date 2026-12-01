// 🐕 BEKÇİ: bir iş akışının çalıştığını garanti eder. GitHub'ın zamanlayıcısına (cron) güvenmez.
// Çalışan ya da sırada bekleyen bir işi yoksa (bu işin kendisi hariç) iş akışını yeniden başlatır.
// Kullanım:
//   node src/watchdog.js komutan.yml          → tarayıcı her 15 dk komutanı kontrol eder, durmuşsa başlatır ve haber verir
//   node src/watchdog.js sorbot.yml --sessiz  → iş 6 saatlik sınırına gelince kendi devamını sıraya koyar
import { send } from './telegram.js';

const [wf] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const quiet = process.argv.includes('--sessiz');
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const NAMES = { 'komutan.yml': 'Komutan', 'sorbot.yml': 'Tarama işi' };

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    signal: AbortSignal.timeout(20000),
    ...opts,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'sorbot-bekci' },
  });
  if (!res.ok && res.status !== 204) throw new Error(`GitHub API ${path} HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

async function main() {
  if (!wf || !repo || !token) return console.log('bekçi: iş akışı adı ya da GitHub bilgisi yok, atlandı');
  const self = String(process.env.GITHUB_RUN_ID || '');
  const runs = (await gh(`/actions/workflows/${wf}/runs?per_page=10`)).workflow_runs || [];
  const alive = runs.find((r) => String(r.id) !== self && ['in_progress', 'queued', 'pending', 'waiting', 'requested'].includes(r.status));
  if (alive) return console.log(`bekçi: ${wf} canlı (#${alive.run_number} ${alive.status})`);
  await gh(`/actions/workflows/${wf}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { otomatik: 'true' } }) });
  console.log(`bekçi: ${wf} başlatıldı`);
  if (!quiet) await send(`🐕 <b>BEKÇİ</b>\n⚠️ ${NAMES[wf] || wf} durmuştu → yeniden başlatıldı. Senin bir şey yapmana gerek yok.`);
}

main().catch((e) => console.log(`bekçi hatası: ${e.message}`));
