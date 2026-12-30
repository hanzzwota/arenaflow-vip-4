const {
  COOKIE_JWT, checkOrigin, clearCookie, cookies, ensureSid,
  json, kv, rone, setCookie
} = require('../_lib');

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function account(jwt) {
  const result = { connected: true };
  result.info = await rone('/info?lang=id', undefined, jwt);
  const season = await rone('/season?lang=id', undefined, jwt);
  const sids = Array.isArray(season && season.sids) ? season.sids : [];
  const latest = Math.max(...sids.map(Number).filter(Number.isFinite));
  if (Number.isFinite(latest)) {
    const matches = await rone('/matches?limit=20&sid=' + encodeURIComponent(latest) + '&lang=id', undefined, jwt);
    result.matches = Array.isArray(matches && matches.result) ? matches.result : [];
  } else result.matches = [];
  return result;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!checkOrigin(req)) return json(res, 403, { error: 'Permintaan lintas domain ditolak.' });

  const action = String((req.query && req.query.action) || req.url.split('?')[0].split('/').pop() || '');
  const method = String(req.method || 'GET').toUpperCase();
  const jar = cookies(req);
  const jwt = jar[COOKIE_JWT];

  try {
    if (action === 'account' && method === 'GET') {
      if (!jwt) return json(res, 200, { connected: false });
      try { return json(res, 200, await account(jwt)); }
      catch (error) {
        if (error.authExpired) {
          clearCookie(res, COOKIE_JWT);
          return json(res, 200, { connected: false, error: error.message });
        }
        return json(res, 200, { connected: true, error: error.message });
      }
    }

    if (method !== 'POST') return json(res, 405, { error: 'Metode tidak didukung.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 250000) return json(res, 413, { error: 'Permintaan terlalu besar.' });

    if (action === 'send-vc' || action === 'login') {
      const role_id = Number(body.role_id);
      const zone_id = Number(body.zone_id);
      if (!validId(role_id) || !validId(zone_id)) return json(res, 400, { error: 'Isi Game ID dan Server ID dengan angka yang benar.' });
      if (action === 'send-vc') {
        await rone('/auth/send-vc', { role_id, zone_id });
        return json(res, 200, { ok: true });
      }
      const vc = Number(body.vc);
      if (!Number.isInteger(vc) || vc < 1000 || vc > 9999) return json(res, 400, { error: 'Masukkan kode verifikasi 4 digit.' });
      const data = await rone('/auth/login', { role_id, zone_id, vc });
      const token = data && (data.jwt || data.token);
      if (!token || typeof token !== 'string') return json(res, 502, { error: 'Login API tidak mengembalikan token sesi.' });
      setCookie(res, COOKIE_JWT, token);
      return json(res, 200, { ok: true });
    }

    if (action === 'logout') {
      try { if (jwt) await rone('/auth/logout', {}, jwt); }
      finally { clearCookie(res, COOKIE_JWT); }
      return json(res, 200, { ok: true });
    }

    if (action === 'overlay' || action === 'new-link') {
      const sid = ensureSid(req, res);
      const sessionKey = `af:overlay:${sid}`;
      let state = {};
      const saved = await kv(['GET', sessionKey]);
      if (saved) { try { state = JSON.parse(saved); } catch {} }

      if (action === 'new-link') {
        const oldToken = state.token;
        state.token = require('node:crypto').randomBytes(24).toString('hex');
        if (oldToken) await kv(['DEL', `af:token:${oldToken}`]);
        await kv(['SET', `af:token:${state.token}`, sid, 'EX', 31536000]);
        await kv(['SET', sessionKey, JSON.stringify(state), 'EX', 31536000]);
        return json(res, 200, { ok: true });
      }

      if (typeof body.html === 'string') state.html = body.html;
      if (typeof body.vip === 'string') state.vip = body.vip;
      if (!state.token) state.token = require('node:crypto').randomBytes(24).toString('hex');
      state.anim = body.anim || state.anim || null;
      await kv(['SET', `af:token:${state.token}`, sid, 'EX', 31536000]);
      await kv(['SET', sessionKey, JSON.stringify(state), 'EX', 31536000]);
      return json(res, 200, { path: `/api/overlay/${state.token}` });
    }

    return json(res, 404, { error: 'Rute API ARENAFLOW tidak ditemukan.' });
  } catch (error) {
    if (error.authExpired) clearCookie(res, COOKIE_JWT);
    const status = Number(error.status) || (error.noRetry ? 400 : 502);
    return json(res, status, { error: error.message || 'Permintaan gagal.' });
  }
};
