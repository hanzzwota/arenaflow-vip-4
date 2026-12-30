// ARENAFLOW local server. Requires Node.js 18+. Run: node server.js
const http = require('http'), fs = require('fs'), crypto = require('crypto');
const API_BASES = [
  'https://arena.fastapicloud.dev/api/user',
  'https://arena.rone.dev/api/user'
];
const PORT = Number(process.env.PORT || 3000);
const API_USER_AGENT = 'ARENAFLOW/1.0 (+https://github.com/hanzzwota/arenaflow-vip-4)';
let jwt = null; // kept in server memory only; never sent to the browser

// Keep the last overlay and its private OBS token across restarts.
const FILE = __dirname + '/overlay.json';
const newToken = () => crypto.randomBytes(24).toString('hex');
let ov;
try { ov = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { ov = { token: newToken(), html: '' }; }
if (!ov.token) ov.token = newToken();
const save = () => fs.writeFileSync(FILE, JSON.stringify({ token: ov.token, html: ov.html, vip: ov.vip }));
save();

function overlayPage() {
  const source = fs.readFileSync(__dirname + '/index.html', 'utf8');
  const css = source.match(/<style>[\s\S]*?<\/style>/)?.[0];
  const fx = source.match(/<script id="fx">[\s\S]*?<\/script>/)?.[0];
  if (!css || !fx) throw Error('Template overlay tidak ditemukan');
  return `<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=Inter:wght@400;600&display=swap" rel="stylesheet">
${css}<style>html,body{background:transparent!important;margin:0;padding:0}#box{container-type:inline-size;padding:12px}</style>
<div id="box"></div>${fx}<script>
let html = '', seen = null;
async function tick() {
  try {
    const r = await fetch(location.pathname + '/data');
    if (r.ok) {
      const j = await r.json();
      if (j.html !== html) {
        const box = document.getElementById('box');
        html = j.html;
        location.pathname.endsWith('/vip') ? vipSwap(box, html) : box.innerHTML = html;
      }
      const id = j.anim ? j.anim.id : 0, o = document.getElementById('ov');
      if (seen !== null && id && id !== seen && o) j.anim.b ? banner(o, j.anim.b, j.anim.d, j.anim.t) : o.animate(j.anim.f, { duration: j.anim.d, easing: 'ease-in-out' });
      seen = id;
    }
  } catch {}
  setTimeout(tick, 700);
}
tick();
</script>`;
}

async function call(path, body) {
  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': API_USER_AGENT
  };
  if (jwt) headers.Authorization = 'Bearer ' + jwt;
  let lastError;
  for (const base of API_BASES) {
    try {
      const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12000)
      });
      // Preserve large battle IDs as strings (JavaScript numbers lose precision).
      const text = (await r.text()).replace(/"bid":\s*(\d+)/g, '"bid":"$1"');
      let j;
      try { j = JSON.parse(text); } catch { j = {}; }
      if (r.status === 401) {
        jwt = null;
        const error = Error(j.msg || j.message || 'Sesi akun berakhir. Sambungkan ulang akun.');
        error.noRetry = true;
        throw error;
      }
      if ([403, 500, 502, 503, 504].includes(r.status)) {
        lastError = Error(j.msg || j.message || 'API sementara tidak tersedia (' + r.status + ')');
        continue;
      }
      if (!r.ok || j.code !== 0) {
        const error = Error(j.msg || j.message || 'API menolak permintaan (' + r.status + ')');
        error.noRetry = true;
        throw error;
      }
      return j.data;
    } catch (e) {
      if (e.noRetry) throw e;
      lastError = e;
    }
  }
  throw lastError || Error('API tidak merespons. Coba lagi beberapa saat.');
}

async function account() {
  if (!jwt) return { connected: false };
  const out = { connected: true };
  try {
    out.info = await call('/info?lang=id');
    const season = await call('/season?lang=id');
    const sids = Array.isArray(season?.sids) ? season.sids : [];
    if (sids.length) {
      const latest = Math.max(...sids.map(Number).filter(Number.isFinite));
      if (Number.isFinite(latest)) {
        const matches = await call('/matches?limit=20&sid=' + encodeURIComponent(latest) + '&lang=id');
        out.matches = Array.isArray(matches?.result) ? matches.result : [];
      }
    }
  } catch (e) { out.error = e.message; out.connected = !!jwt; }
  return out;
}

http.createServer(async (req, res) => {
  const send = (code, data, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(data) : data);
  };
  const pathname = String(req.url || '').split('?')[0].replace(/^\/api\/local(?=\/|$)/, '/local');
  const allowedHosts = ['localhost:' + PORT, '127.0.0.1:' + PORT];
  if (!allowedHosts.includes(req.headers.host)) return send(403, { error: 'Host tidak diizinkan' });
  try {
    if (req.method === 'GET' && pathname === '/') return send(200, fs.readFileSync(__dirname + '/index.html'), 'text/html');
    if (req.method === 'GET' && pathname === '/overlay/' + ov.token) return send(200, overlayPage(), 'text/html');
    if (req.method === 'GET' && pathname === '/overlay/' + ov.token + '/data') return send(200, { html: ov.html, anim: ov.anim });
    if (req.method === 'GET' && pathname === '/overlay/' + ov.token + '/vip') return send(200, overlayPage(), 'text/html');
    if (req.method === 'GET' && pathname === '/overlay/' + ov.token + '/vip/data') return send(200, { html: ov.vip || '' });
    if (req.method === 'GET' && pathname === '/local/account') return send(200, await account());
    if (req.method !== 'POST' || !String(req.headers['content-type'] || '').startsWith('application/json')) return send(404, { error: 'Rute tidak ditemukan' });
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 300000) throw Error('Permintaan terlalu besar'); }
    const body = JSON.parse(raw || '{}');
    const { role_id, zone_id, vc } = body;
    if (pathname === '/local/overlay') {
      if (typeof body.html === 'string') ov.html = body.html;
      if (typeof body.vip === 'string') ov.vip = body.vip;
      if (typeof body.html === 'string' || typeof body.vip === 'string') save();
      if (body.anim) ov.anim = body.anim;
      return send(200, { path: '/overlay/' + ov.token });
    }
    if (pathname === '/local/new-link') { ov.token = newToken(); save(); return send(200, { ok: true }); }
    if (pathname === '/local/send-vc') await call('/auth/send-vc', { role_id, zone_id });
    else if (pathname === '/local/login') {
      const d = await call('/auth/login', { role_id, zone_id, vc });
      jwt = d?.jwt || d?.token;
      if (!jwt) throw Error('Login API tidak mengembalikan token');
    } else if (pathname === '/local/logout') {
      try { if (jwt) await call('/auth/logout', {}); } finally { jwt = null; }
    } else return send(404, { error: 'Rute tidak ditemukan' });
    send(200, { ok: true });
  } catch (e) { send(400, { error: e.message || 'Permintaan gagal' }); }
}).listen(PORT, '127.0.0.1', () => console.log('ARENAFLOW siap di http://localhost:' + PORT));
