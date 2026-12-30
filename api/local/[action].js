const {
  COOKIE_JWT, COOKIE_SID, checkOrigin, clearCookie, cookies, ensureSid,
  json, rone, setCookie
} = require('../_lib');
const { guard } = require('../_admin');
const { newToken, ownerKey, run } = require('../_db');
const { accountWithProvider, readConfig } = require('../_providers');
const providers = require('../_providers');
const accounts = require('../_accounts');

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

// Hanya kolom yang dikirim yang diubah; upsert mencegah baris ganda
function toRow(body) {
  const row = {};
  const bad = () => { throw Object.assign(new Error('Data overlay tidak valid.'), { status: 400 }); };
  for (const [key, column] of [['html', 'html'], ['vip', 'vip_html']]) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'string') bad();
    row[column] = body[key];
  }
  for (const key of ['game_id', 'server_id']) {
    if (!body[key]) continue;
    if (!/^\d{1,16}$/.test(body[key])) bad();
    row[key] = body[key];
  }
  if (body.anim !== undefined) {
    if (!isObject(body.anim)) bad();
    row.anim = body.anim;
  }
  if (body.state !== undefined) {
    const s = body.state;
    if (!isObject(s) || !['m', 'q', 'f', 'g', 'ids'].every(k => Array.isArray(s[k])) || !isObject(s.u) || !isObject(s.an)) bad();
    row.state = s;
    row.selected_theme = String(s.d).slice(0, 30);
    row.overlay_settings = { ...s.u, tier: s.t, vipTemplate: s.vt || 'list', vipSize: Number(s.vn) || 4 };
    row.animation_settings = s.an;
  }
  return row;
}

const save = row => run(t => t.upsert(row, { onConflict: 'owner_key' }).select('overlay_id').single());

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function account(jwt, roleId, zoneId) {
  const roneAccount = async token => {
    const result = { connected: true };
    const [info, season] = await Promise.all([
      rone('/info?lang=id', undefined, token),
      rone('/season?lang=id', undefined, token)
    ]);
    result.info = info;
    const sids = Array.isArray(season && season.sids) ? season.sids : [];
    const latest = Math.max(...sids.map(Number).filter(Number.isFinite));
    if (Number.isFinite(latest)) {
      const matches = await rone('/matches?limit=20&sid=' + encodeURIComponent(latest) + '&lang=id', undefined, token);
      result.matches = Array.isArray(matches && matches.result) ? matches.result : [];
    } else result.matches = [];
    return result;
  };
  return accountWithProvider({ jwt, roleId, zoneId, roneAccount });
}

function ownerFor(req, res, create = true) {
  const user = accounts.currentUser(req);
  if (user) return ownerKey(`user:${user.id}`);
  const sid = cookies(req)[COOKIE_SID];
  return sid ? ownerKey(sid) : create ? ownerKey(ensureSid(req, res)) : null;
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
    if (await guard(req, res, action)) return;

    if (action === 'provider-mode' && method === 'GET') {
      const cfg = await readConfig();
      return json(res, 200, { mode: cfg.mode, provider: cfg.mode === 'manual' ? cfg.selected : cfg.active });
    }

    if (action === 'account' && method === 'GET') {
      try {
        const key = ownerFor(req, res, false);
        const rows = key ? await run(t => t.select('game_id,server_id').eq('owner_key', key)) : [];
        const row = rows[0] || {};
        const providerCfg = await readConfig();
        const kazumiCanRun = providerCfg.mode === 'manual' ? providerCfg.selected === 'kazumi' : providerCfg.active === 'kazumi';
        if (!jwt && !kazumiCanRun) return json(res, 200, { connected: false });
        return json(res, 200, await account(jwt, row.game_id, row.server_id));
      }
      catch (error) {
        if (error.authExpired) {
          clearCookie(res, COOKIE_JWT);
          return json(res, 200, { connected: false, error: error.message });
        }
        return json(res, 200, { connected: true, error: error.message });
      }
    }

    if (method === 'GET' && (action === 'config' || action === 'overlays')) {
      const key = ownerFor(req, res);
      const columns = action === 'config' ? 'state' : 'id,overlay_id,overlay_name,selected_theme,is_active,created_at,updated_at';
      const rows = key ? await run(t => t.select(columns).eq('owner_key', key)) : [];
      return json(res, 200, action === 'config' ? { state: rows[0]?.state || null } : { overlays: rows });
    }

    if (method !== 'POST') return json(res, 405, { error: 'Metode tidak didukung.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 250000) return json(res, 413, { error: 'Permintaan terlalu besar.' });

    if (action === 'kazumi-account') {
      const roleId = String(body.role_id || ''), zoneId = String(body.zone_id || '');
      if (!/^\d{1,16}$/.test(roleId) || !/^\d{1,8}$/.test(zoneId)) return json(res, 400, { error: 'Isi Game ID dan Zone ID dengan benar.' });
      const cfg = await readConfig();
      const selected = cfg.mode === 'manual' ? cfg.selected : cfg.active;
      if (selected !== 'kazumi') return json(res, 409, { error: 'Provider Kazumi tidak sedang aktif.' });
      try {
        const data = await providers.fetchKazumi(roleId, zoneId);
        await providers.report('kazumi', true);
        return json(res, 200, { connected: true, provider: 'kazumi', info: { name: data.name || 'Akun MLBB', rank_name: data.rank, rank_level: providers.rankLevel(data), win: Number(data.win || 0), lose: Number(data.lose || 0), win_rate: Number(data.wr || 0) }, matches: [] });
      } catch (error) {
        try { await providers.report('kazumi', false, error); } catch {}
        return json(res, 502, { error: error.message || 'Kazumi gagal mengambil data.' });
      }
    }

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
      const owner_key = ownerFor(req, res);
      if (action === 'new-link') {
        await save({ owner_key, overlay_id: newToken() });
        return json(res, 200, { ok: true });
      }
      const { overlay_id } = await save({ ...toRow(body), owner_key });
      return json(res, 200, { path: `/api/overlay/${overlay_id}` });
    }

    if (action === 'delete') {
      const key = ownerFor(req, res, false);
      const rows = key ? await run(t => t.delete().eq('owner_key', key).select('id')) : [];
      return json(res, rows.length ? 200 : 404, rows.length ? { ok: true } : { error: 'Overlay tidak ditemukan.' });
    }

    return json(res, 404, { error: 'Rute API ARENAFLOW tidak ditemukan.' });
  } catch (error) {
    if (error.authExpired) clearCookie(res, COOKIE_JWT);
    const status = Number(error.status) || (error.noRetry ? 400 : 502);
    return json(res, status, { error: error.message || 'Permintaan gagal.' });
  }
};
