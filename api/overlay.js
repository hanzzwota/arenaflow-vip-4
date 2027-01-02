const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./_db');
const { json } = require('./_lib');
const { getSyncSeconds } = require('./_sync');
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
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=Inter:wght@400;600&display=swap" rel="stylesheet">${css}<style>html,body{background:transparent!important;margin:0;padding:0;overflow:hidden}#box{container-type:inline-size;padding:12px}#overlay-content:empty{display:none}</style></head><body><div id="box"><div id="overlay-content"></div></div>${fx}<script>
let html = '', shown = '', seen = null;
async function tick() {
  try {
    const r = await fetch(location.pathname + '/data', { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      const key = (j.html || '').replace(/--d:-\\d+ms|\\bp\\d+a\\b/g, '');
      if (key !== shown) {
        shown = key;
        const box = document.getElementById('overlay-content');
        html = j.html || '';
        location.pathname.endsWith('/vip') ? vipSwap(box, html) : box.innerHTML = html;
        box.querySelectorAll('.pfx [style*="--d"]').forEach(n => n.style.setProperty('--d', '-' + Date.now() % 10000 + 'ms'));
      }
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
    let [state] = await run(t => t.select('html,vip_html,anim,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_game_id,kazumi_server_id,user_id,state').eq('overlay_id', token).eq('is_active', true));
    if (!state) return json(res, 404, { error: 'Link overlay tidak ditemukan atau sudah diganti.' });
    // OBS Browser Source menjadi pemicu sinkronisasi. Tidak bergantung pada halaman Akun.
    // Pakai waktu percobaan (bukan waktu sukses), agar error provider tidak membuat request berulang.
    const isOverlayData = mode === 'data' || (mode === 'vip' && parts[2] === 'data');
    if (isOverlayData && state.kazumi_game_id && state.kazumi_server_id) {
      const lastAttempt = Date.parse(state.kazumi_last_attempt_at || '');
      const due = !Number.isFinite(lastAttempt) || Date.now() - lastAttempt >= (await getSyncSeconds()) * 1000;
      if (due) {
        try {
          await localActions.refreshKazumiForOverlay(token);
          [state] = await run(t => t.select('html,vip_html,anim,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_game_id,kazumi_server_id,user_id,state').eq('overlay_id', token).eq('is_active', true));
        } catch (syncError) {
          // Overlay tetap menyajikan data valid terakhir jika provider sedang gagal.
          console.error('Overlay Kazumi background sync:', syncError.message);
        }
      }
    }
    if (!mode) return sendHtml(res, overlayPage());
    if (mode === 'data') return json(res, 200, await require('./_premium').view(state, false));
    if (mode === 'vip' && parts[2] === 'data') return json(res, 200, await require('./_premium').view(state, true));
    if (mode === 'vip') return sendHtml(res, overlayPage());
    return json(res, 404, { error: 'Rute overlay tidak ditemukan.' });
  } catch (error) {
    return json(res, Number(error.status) || 503, { error: error.message || 'Overlay sementara tidak dapat dimuat.' });
  }
};
