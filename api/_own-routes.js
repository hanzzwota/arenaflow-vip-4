// Rute khusus MLBB API Own. Pilihan provider dan JWT disimpan di cookie HttpOnly per browser.
const { clearCookie, json, setCookie } = require('./_lib');
const own = require('./_provider-own');

const C_PROVIDER = 'af_provider', C_JWT = 'af_own_jwt', C_IDS = 'af_own_ids';
const YEAR = 60 * 60 * 24 * 365;
const positive = v => Number.isSafeInteger(v) && v > 0;

// Mengembalikan true jika request sudah ditangani; false berarti lanjut ke alur lama.
async function handle(req, res, action, jar, method) {
  const active = jar[C_PROVIDER] === 'own';
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const jwt = jar[C_JWT];
  const done = (status, data) => { json(res, status, data); return true; };

  if (action === 'own-status' && method === 'GET') return done(200, { active, authenticated: !!jwt });
  if (action === 'own-provider' && method === 'POST') {
    if (!['own', 'rone'].includes(body.provider)) return done(400, { error: 'Provider tidak valid.' });
    setCookie(res, C_PROVIDER, body.provider, YEAR);
    return done(200, { ok: true });
  }
  if (!active || !['account', 'send-vc', 'login', 'logout', 'own-data'].includes(action)) return false;

  const forget = () => { clearCookie(res, C_JWT); clearCookie(res, C_IDS); };
  try {
    if (action === 'logout' && method === 'POST') { forget(); return done(200, { ok: true }); }
    if ((action === 'send-vc' || action === 'login') && method === 'POST') {
      const role_id = Number(body.role_id), zone_id = Number(body.zone_id);
      if (!positive(role_id) || !positive(zone_id)) return done(400, { error: 'Isi Game ID dan Server ID dengan angka yang benar.' });
      if (action === 'send-vc') { await own.sendVc(role_id, zone_id); return done(200, { ok: true }); }
      const vc = Number(body.vc);
      if (!Number.isInteger(vc) || vc < 1000 || vc > 9999) return done(400, { error: 'Masukkan kode verifikasi 4 digit.' });
      setCookie(res, C_JWT, await own.login(role_id, zone_id, vc));
      setCookie(res, C_IDS, `${role_id}.${zone_id}`);
      return done(200, { ok: true });
    }
    const [roleId, zoneId] = String(jar[C_IDS] || '').split('.').map(Number);
    if (!jwt || !positive(roleId) || !positive(zoneId)) return done(action === 'account' ? 200 : 401, { connected: false, provider: 'own' });
    if (action === 'account') return done(200, await own.account(jwt, roleId, zoneId));

    // GET /api/local/own-data?type=stats|season|matches|match|heroes[&bid=]
    const q = new URL(req.url, 'http://x').searchParams;
    const type = q.get('type'), bid = q.get('bid') || '';
    if (!['stats', 'season', 'matches', 'match', 'heroes'].includes(type) || (type === 'match' && !/^\d{1,30}$/.test(bid))) return done(400, { error: 'Parameter tidak valid.' });
    const data = type === 'match' ? await own.match(jwt, bid) : await own[type](jwt);
    return done(200, { data });
  } catch (error) {
    if (error.authExpired) { forget(); return done(200, { connected: false, provider: 'own', error: error.message }); }
    // Gagal sementara: sesi dan data di browser dipertahankan.
    if (action === 'account') return done(200, { connected: true, provider: 'own', stale: true, error: error.message });
    return done(502, { error: error.message });
  }
}

module.exports = { handle };
