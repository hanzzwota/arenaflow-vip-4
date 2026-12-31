const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./_db');
const { json } = require('./_lib');
const localActions = require('./local/[action]');

let templateParts;
function readTemplate() {
  if (templateParts) return templateParts;
  const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  const css = source.match(/<style>[\s\S]*?<\/style>/);
  const fx = source.match(/<script id="fx">[\s\S]*?<\/script>/);
  if (!css || !fx) throw new Error('Template overlay ARENAFLOW tidak ditemukan.');
  templateParts = { css: css[0], fx: fx[0] };
  return templateParts;
}

function sendHtml(res, html) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Blokir script/handler yang menyusup lewat HTML tersimpan
  const nonce = crypto.randomBytes(16).toString('base64');
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; connect-src 'self'`);
  res.end(html.replace(/<script(?=[ >])/g, `<script nonce="${nonce}"`));
}

function overlayPage() {
  const { css, fx } = readTemplate();
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=Inter:wght@400;600&display=swap" rel="stylesheet">${css}<style>html,body{background:transparent!important;margin:0;padding:0}#box{container-type:inline-size;padding:12px}#overlay-content:empty{display:none}.af-kazumi{margin-top:8px;padding:10px 14px;border:1px solid #ffffff24;border-radius:12px;background:linear-gradient(120deg,#14131ddd,#201831dd);color:#fff;font:600 12px Inter,sans-serif;box-shadow:0 8px 24px #0008;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.af-kazumi[hidden]{display:none}.af-kazumi strong{font:700 15px 'Chakra Petch',sans-serif}.af-kazumi small{display:block;color:#c8c4d4;margin-top:3px}.af-kazumi .af-rank{color:#d9c5ff}.af-kazumi .af-stats{margin-left:auto;color:#ddd}</style></head><body><div id="box"><div id="overlay-content"></div><aside id="account-info" class="af-kazumi" hidden></aside></div>${fx}<script>
let html = '', seen = null;
let accountSignature = '';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function showAccount(account, syncedAt) {
  const node = document.getElementById('account-info');
  if (!account || typeof account !== 'object') { node.hidden = true; node.innerHTML = ''; return; }
  const rank = [account.rank, account.division].filter(Boolean).join(' ');
  const points = account.stars ?? account.points;
  const stats = [];
  if (points !== undefined) stats.push('★ ' + esc(points));
  if (account.win !== undefined) stats.push('WIN ' + esc(account.win));
  if (account.lose !== undefined) stats.push('LOSE ' + esc(account.lose));
  if (account.wr !== undefined) stats.push('WR ' + esc(account.wr) + '%');
  const updated = syncedAt ? new Date(syncedAt).toLocaleTimeString('id-ID') : '';
  node.innerHTML = '<div><strong>' + esc(account.name || 'Akun MLBB') + '</strong><small>Game ID ' + esc(account.game_id || '-') + ' · Zone ID ' + esc(account.zone_id || '-') + '</small></div><div class="af-rank">' + esc(rank || 'Rank tersedia') + '</div>' + (stats.length ? '<div class="af-stats">' + stats.join(' · ') + '</div>' : '') + (updated ? '<small>Data disimpan ' + esc(updated) + '</small>' : '');
  node.hidden = false;
}
async function tick() {
  try {
    const r = await fetch(location.pathname + '/data', { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      if (j.html !== html) {
        const box = document.getElementById('overlay-content');
        html = j.html || '';
        location.pathname.endsWith('/vip') ? vipSwap(box, html) : box.innerHTML = html;
      }
      const signature = JSON.stringify([j.account || null, j.kazumi_synced_at || null]);
      if (signature !== accountSignature) { accountSignature = signature; showAccount(j.account, j.kazumi_synced_at); }
      const id = j.anim ? j.anim.id : 0, o = document.getElementById('ov');
      if (seen !== null && id && id !== seen && o) j.anim.b ? banner(o, j.anim.b, j.anim.d, j.anim.t) : o.animate(j.anim.f, { duration: j.anim.d, easing: 'ease-in-out' });
      seen = id;
    }
  } catch {}
  setTimeout(tick, 900);
}
tick();
</script></body></html>`;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const url = new URL(req.url, 'http://x');
  // Dari rewrite Vercel path ada di ?p=, di server lokal ada di pathname
  const rest = url.searchParams.getAll('p').join('/') || url.pathname.replace(/^\/api\/overlay\/?/, '');
  const parts = rest.split('/').filter(Boolean);
  const [token, mode] = parts;
  if (!/^[a-f0-9]{48}$/.test(token || '') || parts.length > 3) return json(res, 404, { error: 'Link overlay tidak valid.' });
  try {
    if (req.method !== 'GET') return json(res, 405, { error: 'Metode tidak didukung.' });
    let [state] = await run(t => t.select('html,vip_html,anim,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_game_id,kazumi_server_id,user_id').eq('overlay_id', token).eq('is_active', true));
    if (!state) return json(res, 404, { error: 'Link overlay tidak ditemukan atau sudah diganti.' });
    // OBS Browser Source menjadi pemicu sinkronisasi. Tidak bergantung pada halaman Akun.
    // Pakai waktu percobaan (bukan waktu sukses), agar error provider tidak membuat request berulang.
    const isOverlayData = mode === 'data' || (mode === 'vip' && parts[2] === 'data');
    if (isOverlayData && state.kazumi_game_id && state.kazumi_server_id) {
      const lastAttempt = Date.parse(state.kazumi_last_attempt_at || '');
      const due = !Number.isFinite(lastAttempt) || Date.now() - lastAttempt >= 15000;
      if (due) {
        try {
          await localActions.refreshKazumiForOverlay(token);
          [state] = await run(t => t.select('html,vip_html,anim,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_game_id,kazumi_server_id,user_id').eq('overlay_id', token).eq('is_active', true));
        } catch (syncError) {
          // Overlay tetap menyajikan data valid terakhir jika provider sedang gagal.
          console.error('Overlay Kazumi background sync:', syncError.message);
        }
      }
    }
    if (!mode) return sendHtml(res, overlayPage());
    if (mode === 'data') return json(res, 200, { html: state.html || '', anim: state.anim || null, account: state.kazumi_data || null, kazumi_synced_at: state.kazumi_synced_at || null });
    if (mode === 'vip' && parts[2] === 'data') return json(res, 200, { html: state.vip_html, account: state.kazumi_data || null, kazumi_synced_at: state.kazumi_synced_at || null });
    if (mode === 'vip') return sendHtml(res, overlayPage());
    return json(res, 404, { error: 'Rute overlay tidak ditemukan.' });
  } catch (error) {
    return json(res, Number(error.status) || 503, { error: error.message || 'Overlay sementara tidak dapat dimuat.' });
  }
};
