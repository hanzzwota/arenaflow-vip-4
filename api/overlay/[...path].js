const fs = require('node:fs');
const path = require('node:path');
const { json, kv } = require('../_lib');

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
  res.end(html);
}

function overlayPage() {
  const { css, fx } = readTemplate();
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=Inter:wght@400;600&display=swap" rel="stylesheet">${css}<style>html,body{background:transparent!important;margin:0;padding:0}#box{container-type:inline-size;padding:12px}</style></head><body><div id="box"></div>${fx}<script>
let html = '', seen = null;
async function tick() {
  try {
    const r = await fetch(location.pathname + '/data', { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      if (j.html !== html) {
        const box = document.getElementById('box');
        html = j.html || '';
        location.pathname.endsWith('/vip') ? vipSwap(box, html) : box.innerHTML = html;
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
  const pathname = String(req.url || '').split('?')[0];
  const prefix = '/api/overlay/';
  if (!pathname.startsWith(prefix)) return json(res, 404, { error: 'Link overlay tidak ditemukan.' });
  const parts = pathname.slice(prefix.length).split('/').filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return ''; }
  });
  const [token, mode] = parts;
  if (!/^[a-f0-9]{48}$/.test(token || '') || parts.length > 3) return json(res, 404, { error: 'Link overlay tidak valid.' });
  try {
    const sid = await kv(['GET', `af:token:${token}`]);
    if (!sid) return json(res, 404, { error: 'Link overlay tidak ditemukan atau sudah diganti.' });
    const raw = await kv(['GET', `af:overlay:${sid}`]);
    if (!raw) return json(res, 404, { error: 'Data overlay belum tersedia.' });
    const state = JSON.parse(raw);
    if (req.method !== 'GET') return json(res, 405, { error: 'Metode tidak didukung.' });
    if (!mode) return sendHtml(res, overlayPage());
    if (mode === 'data') return json(res, 200, { html: state.html || '', anim: state.anim || null });
    if (mode === 'vip' && parts[2] === 'data') return json(res, 200, { html: state.vip || '' });
    if (mode === 'vip') return sendHtml(res, overlayPage());
    return json(res, 404, { error: 'Rute overlay tidak ditemukan.' });
  } catch (error) {
    return json(res, Number(error.status) || 503, { error: error.message || 'Overlay sementara tidak dapat dimuat.' });
  }
};
