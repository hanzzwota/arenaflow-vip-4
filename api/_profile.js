const { json } = require('./_lib');
const { db, fail, runMlbb } = require('./_db');
const q = require('./_q');
const a = require('./_accounts');

async function handle(req, res, action, method) {
  const isGet = action === 'profile' && method === 'GET';
  if (!isGet && !(method === 'POST' && ['change-password', 'referral'].includes(action))) return false;
  const me = a.currentUser(req);
  if (!me) return json(res, 401, { error: 'Masuk dulu.' }), true;
  const user = await q(db().from('user_accounts').select('username,password_hash,google_email,vip_until,ref_code,referrer_id,created_at').eq('id', me.id).single());
  const b = req.body || {};
  if (isGet) {
    const [orders, grants, mlbb] = await Promise.all([
      q(db().from('vip_orders').select('order_no,plan,total,status').eq('user_id', me.id).order('created_at', { ascending: false }).limit(20)),
      q(db().from('af_grants').select('note,days').eq('user_id', me.id).order('created_at', { ascending: false }).limit(20)),
      runMlbb(t => t.select('game_id,zone_id,is_active').eq('user_id', me.id))
    ]);
    return json(res, 200, { username: user.username, email: user.google_email, linked: !!user.google_email, vipUntil: user.vip_until, code: user.ref_code, orders, grants, mlbb }), true;
  }
  if (action === 'change-password') {
    const next = String(b.password || '');
    if (next.length < 8 || next.length > 128) throw fail('Password baru harus 8–128 karakter.', 400);
    if (!(await a.passwordMatches(String(b.old || '').slice(0, 128), user.password_hash))) throw fail('Password lama salah.', 400);
    await q(db().from('user_accounts').update({ password_hash: await a.passwordHash(next) }).eq('id', me.id));
  } else if (!user.referrer_id && Date.now() - Date.parse(user.created_at) < 7 * 864e5) {
    // Hanya akun baru yang belum menyambungkan MLBB. Kode yang tidak cocok diabaikan.
    const code = String(b.code || '').toUpperCase().slice(0, 16);
    const [ref] = await q(db().from('user_accounts').select('id').eq('ref_code', code).neq('id', me.id).limit(1));
    if (ref && !(await runMlbb(t => t.select('id').eq('user_id', me.id).limit(1))).length) {
      await q(db().from('user_accounts').update({ referrer_id: ref.id }).eq('id', me.id).is('referrer_id', null));
    }
  }
  return json(res, 200, { ok: true }), true;
}
module.exports = { handle };
