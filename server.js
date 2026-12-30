// ARENAFLOW server lokal. Butuh Node.js 18+. Jalankan: node server.js
const http = require('http'), fs = require('fs');
const API = 'https://arena.rone.dev/api/user', PORT = 3000;
let jwt = null; // hanya di memori server, tidak pernah dikirim ke browser

// Link dan tampilan overlay terakhir disimpan agar tetap ada setelah restart
const FILE = __dirname + '/overlay.json';
const newToken = () => require('crypto').randomBytes(16).toString('hex');
let ov;
try { ov = JSON.parse(fs.readFileSync(FILE)); } catch { ov = { token: newToken(), html: '' }; }
const save = () => fs.writeFileSync(FILE, JSON.stringify({ token: ov.token, html: ov.html, vip: ov.vip }));
save();

function overlayPage() {
  const css = fs.readFileSync(__dirname + '/index.html', 'utf8').match(/<style>[\s\S]*?<\/style>/)[0];
  const fx = fs.readFileSync(__dirname + '/index.html', 'utf8').match(/<script id="fx">[\s\S]*?<\/script>/)[0];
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
  const headers = { 'Content-Type': 'application/json' };
  if (jwt) headers.Authorization = 'Bearer ' + jwt;
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers,
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  // ID match bisa terlalu besar untuk angka JavaScript, jadikan teks
  const text = (await r.text()).replace(/"bid":\s*(\d+)/g, '"bid":"$1"');
  let j; try { j = JSON.parse(text); } catch { j = {}; }
  if (r.status === 401) jwt = null;
  if (!r.ok || j.code !== 0) throw Error(j.msg || j.message || 'API menolak permintaan (' + r.status + ')');
  return j.data;
}

async function account() {
  if (!jwt) return { connected: false };
  const out = { connected: true };
  try {
    out.info = await call('/info');
    const { sids = [] } = await call('/season');
    if (sids.length) out.matches = (await call('/matches?limit=20&sid=' + Math.max(...sids))).result;
  } catch (e) { out.error = e.message; out.connected = !!jwt; }
  return out;
}

http.createServer(async (req, res) => {
  const send = (code, data, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
    res.end(type === 'application/json' ? JSON.stringify(data) : data);
  };
  if (!['localhost:' + PORT, '127.0.0.1:' + PORT].includes(req.headers.host)) return send(403, { error: 'Ditolak' });
  try {
    if (req.method === 'GET' && req.url === '/') return send(200, fs.readFileSync(__dirname + '/index.html'), 'text/html');
    if (req.method === 'GET' && req.url === '/overlay/' + ov.token) return send(200, overlayPage(), 'text/html');
    if (req.method === 'GET' && req.url === '/overlay/' + ov.token + '/data') return send(200, { html: ov.html, anim: ov.anim });
    if (req.method === 'GET' && req.url === '/overlay/' + ov.token + '/vip') return send(200, overlayPage(), 'text/html');
    if (req.method === 'GET' && req.url === '/overlay/' + ov.token + '/vip/data') return send(200, { html: ov.vip || '' });
    if (req.method === 'GET' && req.url === '/local/account') return send(200, await account());
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(404, { error: 'Tidak ada' });
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 300000) throw Error('Terlalu besar'); }
    const body = JSON.parse(raw);
    const { role_id, zone_id, vc } = body;
    if (req.url === '/local/overlay') {
      if (typeof body.html === 'string') ov.html = body.html;
      if (typeof body.vip === 'string') ov.vip = body.vip;
      if (typeof body.html === 'string' || typeof body.vip === 'string') save();
      if (body.anim) ov.anim = body.anim;
      return send(200, { path: '/overlay/' + ov.token });
    }
    if (req.url === '/local/new-link') { ov.token = newToken(); save(); return send(200, { ok: true }); }
    if (req.url === '/local/send-vc') await call('/auth/send-vc', { role_id, zone_id });
    else if (req.url === '/local/login') {
      const d = await call('/auth/login', { role_id, zone_id, vc });
      jwt = d.jwt || d.token;
      if (!jwt) throw Error('Login tidak mengembalikan token');
    } else if (req.url === '/local/logout') {
      try { if (jwt) await call('/auth/logout', {}); } finally { jwt = null; }
    } else return send(404, { error: 'Tidak ada' });
    send(200, { ok: true });
  } catch (e) { send(400, { error: e.message }); }
}).listen(PORT, '127.0.0.1', () => console.log('Buka http://localhost:' + PORT));
