const { runUsers } = require('./_db');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=40');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'Metode tidak didukung.' }));
  }
  try {
    const ids = new Set();
    const pageSize = 1000;
    let from = 0;
    while (true) {
      const rows = await runUsers(t => t
        .select('user_id')
        .eq('is_active', true)
        .not('user_id', 'is', null)
        .range(from, from + pageSize - 1));
      for (const row of rows || []) if (row.user_id) ids.add(row.user_id);
      if (!rows || rows.length < pageSize) break;
      from += pageSize;
      if (from >= 100000) break;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = 200;
    return res.end(JSON.stringify({ overlayUsers: ids.size, source: 'database' }));
  } catch (error) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = 200;
    return res.end(JSON.stringify({ overlayUsers: null, source: 'unavailable' }));
  }
};
