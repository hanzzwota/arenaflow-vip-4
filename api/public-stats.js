const { runUsers } = require('./_db');

const BASE = 372; // angka awal tampilan
const SINCE = '2026-12-31T05:56:00Z'; // akun yang daftar setelah ini menambah angka

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=40');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Metode tidak didukung.' }));
  }
  try {
    const pageSize = 1000;
    let added = 0;
    for (let from = 0; ; from += pageSize) {
      const rows = await runUsers(t => t.select('id').gt('created_at', SINCE).order('id').range(from, from + pageSize - 1));
      added += rows.length;
      if (rows.length < pageSize) break;
    }
    res.statusCode = 200;
    return res.end(JSON.stringify({ overlayUsers: BASE + added, source: 'database' }));
  } catch (error) {
    res.statusCode = 200;
    return res.end(JSON.stringify({ overlayUsers: null, source: 'unavailable' }));
  }
};
