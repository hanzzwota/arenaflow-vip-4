// Server lokal: menjalankan fungsi yang sama dengan Vercel. Jalankan: node --env-file=.env server.js
const http = require('node:http');
const fs = require('node:fs');
const local = require('./api/local/[action].js');
const overlay = require('./api/overlay.js');
const publicStats = require('./api/public-stats.js');
const PORT = Number(process.env.PORT || 3000);

http.createServer(async (req, res) => {
  const reply = (code, text) => { res.statusCode = code; res.end(text); };
  if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return reply(403, 'Host tidak diizinkan');
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return reply(200, fs.readFileSync(__dirname + '/index.html'));
    }
    if (pathname === '/landing.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return reply(200, fs.readFileSync(__dirname + '/landing.html'));
    }
    if (pathname.startsWith('/api/overlay/')) return await overlay(req, res);
    if (pathname === '/api/public-stats') return await publicStats(req, res);
    if (!pathname.startsWith('/api/local/')) return reply(404, 'Rute tidak ditemukan');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 300000) return reply(413, 'Permintaan terlalu besar');
    }
    req.body = raw ? JSON.parse(raw) : {};
    await local(req, res);
  } catch {
    reply(400, 'Permintaan gagal');
  }
}).listen(PORT, '127.0.0.1', () => console.log('ARENAFLOW siap di http://localhost:' + PORT));
