// Pembayaran (tahap 3) belum dibuat: halaman Premium hanya menampilkan harga.
const { json } = require('./_lib');
const { db } = require('./_db');
const q = require('./_q');

async function handle(req, res, action, method) {
  if (action === 'shop' && method === 'GET') {
    const [row] = await q(db().from('app_settings').select('value').eq('key', 'prices'));
    return json(res, 200, { prices: row?.value || { mingguan: 10000, bulanan: 20000, tahunan: 150000 }, order: null, links: [] }), true;
  }
  if (['order-create', 'order-paid', 'order-proof'].includes(action)) return json(res, 503, { error: 'Pembayaran belum dibuka.' }), true;
  return false;
}
module.exports = { handle };
