const { runUsers } = require('./_db');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=40');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Metode tidak didukung.' }));
  }

  try {
    const ids = new Set();
    const pageSize = 1000;
    let from = 0;

    while (true) {
      const rows = await runUsers(t => t
        .select('id')
        .range(from, from + pageSize - 1));

      for (const row of rows || []) {
        if (row.id) ids.add(row.id);
      }

      if (!rows || rows.length < pageSize) break;
      from += pageSize;
    }

    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;

    return res.end(JSON.stringify({
      overlayUsers: ids.size,
      source: 'database'
    }));

  } catch (error) {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 503;

    return res.end(JSON.stringify({
      overlayUsers: null,
      source: 'unavailable'
    }));
  }
};
