// Trial 3 hari: sekali per akun, per Gmail, dan per akun MLBB.
const { json } = require('./_lib');
const { db, fail, runMlbb } = require('./_db');
const q = require('./_q');
const a = require('./_accounts');

async function status(userId) {
  const user = await q(db().from('user_accounts').select('google_email').eq('id', userId).single());
  const [setting] = await q(db().from('app_settings').select('value').eq('key', 'trial'));
  const need = setting?.value || {};
  const mlbb = await runMlbb(t => t.select('game_id,zone_id').eq('user_id', userId));
  let used = (await q(db().from('af_trials').select('user_id').eq('user_id', userId))).length > 0;
  if (!used && user.google_email) used = (await q(db().from('af_trials').select('user_id').eq('email', user.google_email.toLowerCase()))).length > 0;
  for (const m of mlbb) if (!used) used = (await q(db().from('af_trial_mlbb').select('user_id').eq('game_id', m.game_id).eq('zone_id', m.zone_id))).length > 0;
  const rules = [];
  if (need.google !== false) rules.push({ text: 'Gmail sudah diverifikasi', done: !!user.google_email });
  if (need.mlbb !== false) rules.push({ text: 'Akun MLBB tersambung', done: mlbb.length > 0 });
  return { available: !used, rules, note: need.note || '' };
}
async function handle(req, res, action, method) {
  if (!(action === 'trial' && method === 'GET') && !(action === 'trial-claim' && method === 'POST')) return false;
  const me = a.currentUser(req);
  if (!me) return json(res, 401, { error: 'Masuk dulu.' }), true;
  const s = await status(me.id);
  if (action === 'trial') return json(res, 200, s), true;
  if (!s.available) throw fail('Trial sudah pernah dipakai.', 409);
  if (!s.rules.every(r => r.done)) throw fail('Syarat trial belum terpenuhi.', 400);
  if (!(await q(db().rpc('af_claim_trial', { p_user: me.id })))) throw fail('Trial sudah pernah dipakai.', 409);
  return json(res, 200, { ok: true }), true;
}
module.exports = { handle };
