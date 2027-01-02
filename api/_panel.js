// Endpoint halaman admin (#admin). Semua aksi wajib sesi admin.
const { json } = require('./_lib');
const { db, fail } = require('./_db');
const { isAdmin } = require('./_admin');
const ok = async query => { const { data, error } = await query; if (error) { console.error('Panel:', error.code, error.message); throw fail('Data admin gagal diproses. Pastikan semua migrasi sudah dijalankan.'); } return data; };
const log = (action, detail) => ok(db().from('admin_logs').insert({ action, detail }));
const int = (v, min, max, name) => { const n = Number(v); if (v === '' || !Number.isInteger(n) || n < min || n > max) throw fail(`${name} harus angka ${min}–${max}.`, 400); return n; };
const uuid = v => { if (!/^[0-9a-f-]{36}$/i.test(String(v))) throw fail('ID tidak valid.', 400); return String(v); };
const save = async (key, value) => { await ok(db().from('app_settings').upsert({ key, value }, { onConflict: 'key' })); await log('ubah ' + key, value); };

const GET = {
  'admin-summary': async () => {
    const count = async (table, f = q => q) => { const { count: n, error } = await f(db().from(table).select('*', { count: 'exact', head: true })); if (error) throw fail('Ringkasan gagal dimuat.'); return n; };
    return { user: await count('user_accounts'), vipAktif: await count('user_accounts', q => q.gt('vip_until', new Date().toISOString())),
      pesananMenunggu: await count('vip_orders', q => q.eq('status', 'menunggu').gt('expires_at', new Date().toISOString())), pesananAktif: await count('vip_orders', q => q.eq('status', 'aktif')) };
  },
  'admin-orders': async () => {
    await ok(db().from('vip_orders').update({ status: 'kedaluwarsa' }).eq('status', 'menunggu').lt('expires_at', new Date().toISOString()));
    return { orders: await ok(db().from('vip_orders').select('id,order_no,plan,total,status,paid_at,created_at,user:user_accounts!vip_orders_user_id_fkey(username)').order('created_at', { ascending: false }).limit(100)) };
  },
  'admin-users': async req => {
    const s = String(new URL(req.url, 'http://x').searchParams.get('q') || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24);
    let q = db().from('user_accounts').select('id,username,google_email,vip_until').order('created_at', { ascending: false }).limit(30);
    if (s) q = q.ilike('username', `%${s.replace(/_/g, '\\_')}%`);
    return { users: await ok(q) };
  },
  'admin-config': async () => ({ settings: Object.fromEntries((await ok(db().from('app_settings').select('key,value'))).map(r => [r.key, r.value])), vouchers: await ok(db().from('vouchers').select('*').order('code')) }),
  'admin-logs': async () => ({ logs: await ok(db().from('admin_logs').select('action,detail,created_at').order('id', { ascending: false }).limit(100)) })
};

const POST = {
  'admin-approve': async b => {
    const id = uuid(b.id);
    if (!(await ok(db().rpc('approve_order', { p_id: id })))) throw fail('Pesanan sudah diproses atau tidak ditemukan.', 409);
    await log('setujui pesanan', { id });
  },
  'admin-reject': async b => {
    const rows = await ok(db().from('vip_orders').update({ status: 'ditolak' }).eq('id', uuid(b.id)).eq('status', 'menunggu').select('order_no'));
    if (!rows.length) throw fail('Pesanan sudah diproses atau tidak ditemukan.', 409);
    await log('tolak pesanan', rows[0]);
  },
  'admin-gift': async b => {
    const detail = { userId: uuid(b.userId), days: int(b.days, 1, 3650, 'Jumlah hari'), note: String(b.note || '').slice(0, 100) };
    const added = await ok(db().rpc('add_vip_days', { p_event: 'gift:' + uuid(b.eventId), p_user: detail.userId, p_days: detail.days, p_note: detail.note || 'Gift admin' }));
    if (added) await log('gift Premium', detail);
  },
  'admin-revoke': async b => {
    const rows = await ok(db().from('user_accounts').update({ vip_until: null }).eq('id', uuid(b.userId)).select('username'));
    if (!rows.length) throw fail('User tidak ditemukan.', 404);
    await log('cabut Premium', rows[0]);
  },
  'admin-prices': b => save('prices', Object.fromEntries(['mingguan', 'bulanan', 'tahunan'].map(k => [k, int(b[k], 1000, 10000000, 'Harga ' + k)]))),
  'admin-limits': b => save('limits', { freeSlots: int(b.freeSlots, 1, 20, 'Slot gratis'), premiumSlots: int(b.premiumSlots, 1, 20, 'Slot Premium'), freeHours: int(b.freeHours, 1, 24, 'Jam gratis') }),
  'admin-trial': b => save('trial', { google: b.google === true, mlbb: b.mlbb === true, note: String(b.note || '').slice(0, 200) }),
  'admin-referral': b => save('referral', { max: int(b.max, 0, 365, 'Batas bonus') }),
  'admin-proof': b => save('proof', Object.fromEntries(['tiktok', 'discord'].map(k => {
    const on = b[k]?.on === true, url = String(b[k]?.url || '').trim().slice(0, 200);
    if ((on || url) && !/^https:\/\/\S+$/.test(url)) throw fail(`Link ${k} harus diawali https://`, 400);
    return [k, { on, url }];
  }))),
  'admin-voucher': async b => {
    const code = String(b.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(code)) throw fail('Kode voucher 3–20 huruf atau angka.', 400);
    const expires = b.expires ? new Date(b.expires + 'T23:59:59+07:00') : null;
    if (expires && isNaN(expires)) throw fail('Tanggal tidak valid.', 400);
    const row = { code, percent: int(b.percent, 1, 99, 'Diskon'), quota: int(b.quota, 0, 100000, 'Kuota'), expires_at: expires && expires.toISOString() };
    await ok(db().from('vouchers').upsert(row, { onConflict: 'code' }));
    await log('simpan voucher', row);
  },
  'admin-voucher-delete': async b => { const code = String(b.code || ''); await ok(db().from('vouchers').delete().eq('code', code)); await log('hapus voucher', { code }); }
};

async function handle(req, res, action, method) {
  const map = method === 'POST' ? POST : GET;
  if (!Object.hasOwn(map, action)) return false;
  if (!isAdmin(req)) return json(res, 401, { error: 'Silakan login sebagai admin dulu.' }), true;
  const out = await map[action](method === 'POST' ? req.body || {} : req);
  return json(res, 200, out || { ok: true }), true;
}
module.exports = { handle };
