const {
  COOKIE_JWT, COOKIE_SID, checkOrigin, clearCookie, cookies, ensureSid,
  json, rone, setCookie
} = require('../_lib');
const { guard, isAdmin } = require('../_admin');
const { newToken, ownerKey, run, runUsers } = require('../_db');
const { accountWithProvider, readConfig } = require('../_providers');
const providers = require('../_providers');
const accounts = require('../_accounts');
const { statCount, initialKazumiStats, applyKazumiDelta } = require('../_kazumi-stats');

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
  if (isAdmin(req)) return ownerKey('admin:global');
  const sid = cookies(req)[COOKIE_SID];
  return sid ? ownerKey(sid) : create ? ownerKey(ensureSid(req, res)) : null;
}

function kazumiActorFor(req) {
  const user = accounts.currentUser(req);
  if (user) return { id: user.id, key: ownerKey(`user:${user.id}`), admin: false };
  if (isAdmin(req)) return { id: null, key: ownerKey('admin:global'), admin: true };
  return null;
}

async function kazumiRowFor(actor) {
  const rows = await run(t => t.select('id,owner_key,user_id,overlay_id,kazumi_game_id,kazumi_server_id,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_last_error,kazumi_baseline,kazumi_session,kazumi_history').eq('owner_key', actor.key));
  const row = rows[0] || null;
  if (!row) return { key: actor.key, row: null };
  if (actor.id && row.user_id && row.user_id !== actor.id) throw Object.assign(new Error('Data akun tidak dimiliki pengguna ini.'), { status: 403 });
  if (actor.id && !row.user_id) await run(t => t.update({ user_id: actor.id }).eq('owner_key', actor.key).is('user_id', null));
  return { key: actor.key, row: { ...row, user_id: actor.id || row.user_id || null } };
}

function kazumiSnapshot(row, extra = {}) {
  return {
    connected: !!(row && row.kazumi_data), provider: row && row.kazumi_data ? 'kazumi' : null,
    role_id: row?.kazumi_game_id || null, zone_id: row?.kazumi_server_id || null,
    account: row?.kazumi_data || null, synced_at: row?.kazumi_synced_at || null,
    baseline: row?.kazumi_baseline || null, session: row?.kazumi_session || null,
    history: Array.isArray(row?.kazumi_history) ? row.kazumi_history : [],
    error: row?.kazumi_last_error || null,
    overlay_path: row?.overlay_id ? `/api/overlay/${row.overlay_id}` : null,
    ...extra
  };
}


async function actorUpdate(actor, values, refine = q => q) {
  return run(t => {
    let q = t.update(values).eq('owner_key', actor.key);
    q = actor.id ? q.eq('user_id', actor.id) : q.is('user_id', null);
    return refine(q);
  });
}
function inputIds(body) {
  const roleId = String(body.role_id || ''), zoneId = String(body.zone_id || '');
  if (!/^\d{1,16}$/.test(roleId) || /^0+$/.test(roleId) || !/^\d{1,8}$/.test(zoneId) || /^0+$/.test(zoneId)) throw Object.assign(new Error('Isi Game ID dan Zone ID dengan benar.'), { status: 400 });
  return { roleId, zoneId };
}

async function kazumiTelemetry(ok, error) {
  try { await providers.report('kazumi', ok, error, { scope: 'personal' }); }
  catch (e) { console.error('Provider telemetry:', e.message); }
}

async function saveKazumi(actor, roleId, zoneId, account, syncedAt) {
  const { key, row: existingRow } = await kazumiRowFor(actor);
  const sameAccount = (existingRow?.kazumi_game_id === roleId && existingRow?.kazumi_server_id === zoneId)
    || (existingRow?.kazumi_baseline?.role_id === roleId && existingRow?.kazumi_baseline?.zone_id === zoneId);
  const prior = sameAccount ? existingRow : null;
  const init = initialKazumiStats(account, syncedAt);
  const previousStats = prior?.kazumi_data || { win: prior?.kazumi_baseline?.last_win ?? prior?.kazumi_baseline?.win, lose: prior?.kazumi_baseline?.last_lose ?? prior?.kazumi_baseline?.lose };
  const stats = prior?.kazumi_baseline && Object.keys(prior.kazumi_baseline).length
    ? applyKazumiDelta({ win: previousStats.win, lose: previousStats.lose, session: prior.kazumi_session, history: prior.kazumi_history }, account, syncedAt)
    : init;
  const baseline = prior?.kazumi_baseline && Object.keys(prior.kazumi_baseline).length
    ? { ...prior.kazumi_baseline, last_win: statCount(account, 'win'), last_lose: statCount(account, 'lose'), role_id: roleId, zone_id: zoneId }
    : { ...init.baseline, role_id: roleId, zone_id: zoneId };
  const values = {
    ...(actor.id ? { user_id: actor.id } : {}),
    is_active: true,
    kazumi_game_id: roleId, kazumi_server_id: zoneId,
    kazumi_data: { ...account, game_id: roleId, zone_id: zoneId },
    kazumi_baseline: baseline,
    kazumi_session: prior?.kazumi_baseline && Object.keys(prior.kazumi_baseline).length ? stats.session : init.session,
    kazumi_history: prior?.kazumi_baseline && Object.keys(prior.kazumi_baseline).length ? stats.history : init.history,
    kazumi_synced_at: syncedAt, kazumi_last_attempt_at: null, kazumi_last_error: null
  };
  const saved = existingRow
    ? await actorUpdate(actor, values, q => q.select('overlay_id').single())
    : await run(t => t.insert({ owner_key: key, ...values }).select('overlay_id').single());
  return { ...kazumiSnapshot({ ...saved, overlay_id: saved.overlay_id, ...values }), changed: true, hadOverlay: !!existingRow?.overlay_id };
}
const kazumiRefreshes = new Map();
async function refreshKazumi(actor, force = false) {
  const { key, row } = await kazumiRowFor(actor);
  if (!row?.kazumi_data) throw Object.assign(new Error('Akun Kazumi belum dihubungkan.'), { status: 409 });
  const now = Date.now(), lastSuccess = Date.parse(row.kazumi_synced_at || ''), lastAttempt = Date.parse(row.kazumi_last_attempt_at || '');
  if (Number.isFinite(lastAttempt) && now - lastAttempt < 15000) return kazumiSnapshot(row, { cached: true });
  if (!force && Number.isFinite(lastSuccess) && now - lastSuccess < 55000) return kazumiSnapshot(row, { cached: true });
  if (kazumiRefreshes.has(key)) return kazumiRefreshes.get(key);
  const task = (async () => {
    const attemptedAt = new Date().toISOString();
    const claimed = await run(t => {
      let query = t.update({ kazumi_last_attempt_at: attemptedAt }).eq('owner_key', key);
      query = actor.id ? query.eq('user_id', actor.id) : query.is('user_id', null);
      query = row.kazumi_last_attempt_at ? query.eq('kazumi_last_attempt_at', row.kazumi_last_attempt_at) : query.is('kazumi_last_attempt_at', null);
      return query.select('id');
    });
    if (!claimed.length) {
      const latest = await kazumiRowFor(actor);
      return kazumiSnapshot(latest.row, { cached: true });
    }
    let data;
    try { data = await providers.fetchKazumi(row.kazumi_game_id, row.kazumi_server_id); }
    catch (error) {
      await kazumiTelemetry(false, error);
      const message = String(error.message || 'Kazumi gagal mengambil data.').slice(0, 220);
      try {
        await actorUpdate(actor, { kazumi_last_error: message }, q => q
          .eq('kazumi_game_id', row.kazumi_game_id).eq('kazumi_server_id', row.kazumi_server_id)
          .eq('kazumi_last_attempt_at', attemptedAt));
      } catch (saveError) { console.error('Kazumi error status:', saveError.message); }
      const latest = await kazumiRowFor(actor);
      return kazumiSnapshot(latest.row, { stale: true, error: message });
    }
    await kazumiTelemetry(true);
    const syncedAt = new Date().toISOString();
    try {
      const delta = applyKazumiDelta({ win: row.kazumi_data?.win, lose: row.kazumi_data?.lose, session: row.kazumi_session, history: row.kazumi_history }, data, syncedAt);
      const oldBaseline = row.kazumi_baseline && Object.keys(row.kazumi_baseline).length
        ? row.kazumi_baseline : initialKazumiStats(row.kazumi_data, syncedAt).baseline;
      const baseline = { ...oldBaseline, last_win: statCount(data, 'win'), last_lose: statCount(data, 'lose'), role_id: row.kazumi_game_id, zone_id: row.kazumi_server_id };
      const persisted = await actorUpdate(actor, {
        kazumi_data: { ...data, game_id: row.kazumi_game_id, zone_id: row.kazumi_server_id },
        kazumi_baseline: baseline, kazumi_session: delta.session, kazumi_history: delta.history,
        kazumi_synced_at: syncedAt, kazumi_last_error: null
      }, q => q.eq('kazumi_game_id', row.kazumi_game_id).eq('kazumi_server_id', row.kazumi_server_id)
        .eq('kazumi_last_attempt_at', attemptedAt).select('id'));
      if (!persisted.length) {
        const latest = await kazumiRowFor(actor);
        return kazumiSnapshot(latest.row, { cached: true });
      }
    } catch (error) {
      console.error('Kazumi sync persistence:', error.message);
      return kazumiSnapshot(row, { stale: true, error: 'Data Kazumi berhasil diambil, tetapi penyimpanan belum berhasil. Data terakhir tetap digunakan.' });
    }
    const latest = await kazumiRowFor(actor);
    return kazumiSnapshot(latest.row, { refreshed: true });
  })();
  kazumiRefreshes.set(key, task);
  try { return await task; }
  finally { kazumiRefreshes.delete(key); }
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

    if (action === 'kazumi-status' && method === 'GET') {
      const actor = kazumiActorFor(req);
      if (!actor) return json(res, 401, { error: 'Masuk untuk melihat koneksi Kazumi.' });
      const { row } = await kazumiRowFor(actor);
      return json(res, 200, kazumiSnapshot(row));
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

    if (action === 'kazumi-history' && method === 'GET') {
      const actor = kazumiActorFor(req);
      if (!actor) return json(res, 401, { error: 'Masuk untuk melihat riwayat Kazumi.' });
      const { row } = await kazumiRowFor(actor);
      return json(res, 200, { connected: !!row?.kazumi_data, session: row?.kazumi_session || null, baseline: row?.kazumi_baseline || null, history: row?.kazumi_history || [] });
    }

    if (method !== 'POST') return json(res, 405, { error: 'Metode tidak didukung.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 900000) return json(res, 413, { error: 'Permintaan terlalu besar.' });

    if (action === 'kazumi-account') {
      const actor = kazumiActorFor(req);
      if (!actor) return json(res, 401, { error: 'Masuk untuk menghubungkan Kazumi.' });
      const { roleId, zoneId } = inputIds(body);
      let data;
      try {
        data = await providers.fetchKazumi(roleId, zoneId);
      } catch (error) {
        await kazumiTelemetry(false, error);
        return json(res, 502, { error: error.message || 'Kazumi gagal mengambil data. Data akun sebelumnya tetap tersimpan.' });
      }
      await kazumiTelemetry(true);
      const syncedAt = new Date().toISOString();
      const result = await saveKazumi(actor, roleId, zoneId, data, syncedAt);
      return json(res, 200, { ...result, error: null });
    }

    if (action === 'kazumi-refresh') {
      const actor = kazumiActorFor(req);
      if (!actor) return json(res, 401, { error: 'Masuk untuk menyinkronkan Kazumi.' });
      return json(res, 200, await refreshKazumi(actor, body.force === true));
    }

    if (action === 'kazumi-reset-session') {
      const actor = kazumiActorFor(req);
      if (!actor) return json(res, 401, { error: 'Masuk untuk mereset sesi Kazumi.' });
      const { row } = await kazumiRowFor(actor);
      if (!row?.kazumi_data) return json(res, 409, { error: 'Akun Kazumi belum dihubungkan.' });
      const at = new Date().toISOString();
      const win = statCount(row.kazumi_data, 'win'), lose = statCount(row.kazumi_data, 'lose');
      const baseline = { win, lose, match: win !== null && lose !== null ? win + lose : statCount(row.kazumi_data, 'match'), last_win: win, last_lose: lose, role_id: row.kazumi_game_id, zone_id: row.kazumi_server_id, at };
      const session = { started_at: at, base_win: win, base_lose: lose, win: 0, lose: 0, streak_type: null, streak_count: 0, streak_known: true, last_results: [] };
      await actorUpdate(actor, { kazumi_baseline: baseline, kazumi_session: session, kazumi_last_error: null });
      const latest = await kazumiRowFor(actor);
      return json(res, 200, kazumiSnapshot(latest.row, { reset: true }));
    }

    if (action === 'kazumi-disconnect') {
      const actor = kazumiActorFor(req);
      if (!actor) return json(res, 401, { error: 'Masuk untuk memutuskan Kazumi.' });
      const { row } = await kazumiRowFor(actor);
      if (row) await actorUpdate(actor, {
        kazumi_game_id: null, kazumi_server_id: null, kazumi_data: null,
        kazumi_synced_at: null, kazumi_last_attempt_at: null, kazumi_last_error: null
      });
      return json(res, 200, { ok: true, connected: false, overlay_path: row?.overlay_id ? `/api/overlay/${row.overlay_id}` : null });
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
      const user = accounts.currentUser(req);
      const userRef = user ? { user_id: user.id } : {};
      if (action === 'overlay' && user) {
        const accountRow = await runUsers(t => t.select('is_vip').eq('id', user.id).maybeSingle());
        const u = body.state?.u || {};
        const requestsVip = (u.logoMode && u.logoMode !== 'default') || !!u.logoData || !!u.bannerData || !!String(u.vipText || '').trim();
        if (requestsVip && !accountRow?.is_vip) return json(res, 403, { error: 'Kustomisasi logo, banner, dan teks khusus tersedia untuk akun VIP.' });
      }
      if (action === 'new-link') {
        await save({ owner_key, ...userRef, overlay_id: newToken() });
        return json(res, 200, { ok: true });
      }
      const { overlay_id } = await save({ ...toRow(body), owner_key, ...userRef });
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
