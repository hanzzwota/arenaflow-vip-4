const {
  COOKIE_JWT, COOKIE_SID, checkOrigin, clearCookie, cookies, ensureSid,
  json, rone, setCookie
} = require('../_lib');
const { guard, isAdmin } = require('../_admin');
const { newToken, ownerKey, run, runMlbb, runUsers } = require('../_db');
const { accountWithProvider, readConfig } = require('../_providers');
const providers = require('../_providers');
const { reconcileKazumi } = require('../_kazumi-stats');
const accounts = require('../_accounts');
const { renderOverlay } = require('../_render');
const { getSyncSeconds } = require('../_sync');
const ownRoutes = require('../_own-routes');
const { resetSessionStats, applySessionDelta, mergeManual } = require('../_mlbb-session');
 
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
 
// Admin diperlakukan sebagai satu akun tetap supaya bisa memakai semua fitur member.
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const who = req => (isAdmin(req) ? { id: ADMIN_ID } : accounts.currentUser(req));
 
function ownerFor(req, res, create = true) {
  const user = who(req);
  if (user) return ownerKey(`user:${user.id}`);
  const sid = cookies(req)[COOKIE_SID];
  return sid ? ownerKey(sid) : create ? ownerKey(ensureSid(req, res)) : null;
}
 
async function kazumiRowFor(user) {
  const key = ownerKey(`user:${user.id}`);
  const rows = await run(t => t.select('id,owner_key,user_id,overlay_id,kazumi_game_id,kazumi_server_id,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_last_error,state,animation_settings').eq('owner_key', key));
  const row = rows[0] || null;
  if (!row) return { key, row: null };
  if (row.user_id && row.user_id !== user.id) throw Object.assign(new Error('Data akun tidak dimiliki pengguna ini.'), { status: 403 });
  if (!row.user_id) await run(t => t.update({ user_id: user.id }).eq('owner_key', key).is('user_id', null));
  return { key, row: { ...row, user_id: user.id } };
}
 
let syncSeconds = 15;
function kazumiSnapshot(row, extra = {}) {
  return {
    sync_seconds: syncSeconds,
    connected: !!(row && row.kazumi_data), provider: row && row.kazumi_data ? 'kazumi' : null,
    role_id: row?.kazumi_game_id || null, zone_id: row?.kazumi_server_id || null,
    account: row?.kazumi_data || null, synced_at: row?.kazumi_synced_at || null,
    error: row?.kazumi_last_error || null,
    auto: row?.state?.auto || null,
    session_stats: extra.session_stats || null,
    active_account_id: extra.active_account_id || null,
    accounts: extra.accounts || undefined,
    overlay_path: row?.overlay_id ? `/api/overlay/${row.overlay_id}` : null,
    ...extra
  };
}
 
function inputIds(body) {
  const roleId = String(body.role_id || ''), zoneId = String(body.zone_id || '');
  if (!/^\d{1,16}$/.test(roleId) || /^0+$/.test(roleId) || !/^\d{1,8}$/.test(zoneId) || /^0+$/.test(zoneId)) throw Object.assign(new Error('Isi Game ID dan Zone ID dengan benar.'), { status: 400 });
  return { roleId, zoneId };
}
 
async function mlbbAccountsFor(user) {
  return runMlbb(t => t.select('id,game_id,zone_id,account_data,session_stats,synced_at,last_error,is_active,created_at').eq('user_id', user.id).order('created_at', { ascending: true }));
}
 
async function activeMlbbFor(user) {
  const rows = await runMlbb(t => t.select('id,game_id,zone_id,account_data,session_stats,synced_at,last_error,is_active').eq('user_id', user.id).eq('is_active', true).limit(1));
  return rows[0] || null;
}
 
async function kazumiTelemetry(ok, error) {
  try { await providers.report('kazumi', ok, error, { scope: 'personal' }); }
  catch (e) { console.error('Provider telemetry:', e.message); }
}
 
async function saveKazumi(user, key, roleId, zoneId, account, syncedAt) {
  const existing = await runMlbb(t => t.select('id,session_stats,is_active').eq('user_id', user.id).eq('game_id', roleId).eq('zone_id', zoneId).limit(1));
  const old = existing[0] || null;
  const rows = await run(t => t.select('overlay_id').eq('owner_key', key));
  const overlay = rows[0] || null;
  // Deactivate first to satisfy the partial unique index; account rows remain intact.
  await runMlbb(t => t.update({ is_active:false }).eq('user_id', user.id).eq('is_active', true));
  const values = {
    user_id:user.id, game_id:roleId, zone_id:zoneId,
    account_data:{ ...account, game_id:roleId, zone_id:zoneId },
    session_stats:old?.session_stats || { started_at:syncedAt, base_win:Number(account.win)||0, base_lose:Number(account.lose)||0, win:0, lose:0, streak_type:null, streak_count:0, streak_known:true, last_results:[] },
    synced_at:syncedAt, last_error:null, is_active:true
  };
  const savedAccount = old
    ? await runMlbb(t => t.update(values).eq('id', old.id).eq('user_id', user.id).select('id').single())
    : await runMlbb(t => t.insert(values).select('id').single());
  const overlayValues = {
    user_id:user.id, is_active:true,
    kazumi_game_id:roleId, kazumi_server_id:zoneId,
    kazumi_data:values.account_data, kazumi_synced_at:syncedAt,
    kazumi_last_attempt_at:null, kazumi_last_error:null
  };
  const saved = overlay
    ? await run(t => t.update(overlayValues).eq('owner_key', key).select('overlay_id').single())
    : await run(t => t.insert({ owner_key:key, ...overlayValues }).select('overlay_id').single());
  return { ...kazumiSnapshot({ ...saved, overlay_id:saved.overlay_id, kazumi_data:values.account_data, kazumi_game_id:roleId, kazumi_server_id:zoneId, kazumi_synced_at:syncedAt }, { session_stats:values.session_stats, active_account_id:savedAccount.id }), changed:true, hadOverlay:!!overlay?.overlay_id };
}
 
function kazumiMatchAnimation(row, previous, next) {
  const oldWin = Number(previous?.win), oldLose = Number(previous?.lose);
  const newWin = Number(next?.win), newLose = Number(next?.lose);
  if (![oldWin, oldLose, newWin, newLose].every(Number.isFinite)) return null;
  if (newWin < oldWin || newLose < oldLose) return null;
  const wins = newWin - oldWin, losses = newLose - oldLose;
  if (wins + losses !== 1) return null;
 
  const result = wins === 1 ? 'W' : 'L';
  const settings = row.animation_settings || row.state?.an || {};
  let type = settings[result === 'W' ? 'aw' : 'al'] || 'banner';
  const duration = Math.max(300, Math.min(10000, Number(settings.ad) || 1800));
  const strength = Math.max(1, Math.min(5, Number(settings.ak) || 2));
  if (type === 'off') return null;
  if (result === 'L' && type !== 'imut') {
    const recent = Array.isArray(row.state?.m) ? row.state.m : [];
    if (recent.slice(-2).every(v => v === 'L')) type = 'cry';
  }
  const id = Date.now();
  if (['banner', 'panel', 'cry', 'fire', 'zoom', 'rank', 'imut'].includes(type)) {
    return { id, b: result, t: type, d: duration };
  }
  const color = result === 'W' ? '#4ee39a' : '#ff3b5c';
  const glow = { boxShadow: `0 0 ${20 * strength}px ${6 * strength}px ${color}` };
  const frames = {
    burst: [{ transform: 'scale(1)' }, { transform: `scale(${1 + .04 * strength})`, filter: `brightness(${1 + .3 * strength})`, ...glow }, { transform: 'scale(1)' }],
    sweep: [{ boxShadow: `inset 0 0 0 0 ${color}00` }, { boxShadow: `inset ${110 * strength}px 0 ${60 * strength}px -20px ${color}cc` }, { boxShadow: `inset -${110 * strength}px 0 ${60 * strength}px -20px ${color}cc` }, { boxShadow: `inset 0 0 0 0 ${color}00` }],
    pulse: [{}, glow, {}, glow, {}],
    glitch: [0, -3, 3, -2, 2, 0].map((v, i) => ({ transform: `translateX(${v * strength}px)`, filter: i % 5 ? `hue-rotate(${40 * strength}deg)` : 'none' })),
    crimson: [{}, glow, {}],
    drop: [{}, { transform: `translateY(${6 * strength}px)`, filter: `brightness(${1 - .2 * strength})` }, {}]
  }[type];
  return frames ? { id, f: frames, d: duration } : { id, b: result, t: 'banner', d: duration };
}
 
// Catat match baru di server supaya overlay berubah walau halaman web ditutup.
function applyKazumiMatches(state, previous, next, skipW = 0, skipL = 0) {
  const count = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const [ow, ol, nw, nl] = [previous?.win, previous?.lose, next?.win, next?.lose].map(count);
  if ([ow, ol, nw, nl].includes(null) || nw < ow || nl < ol) return { state, results: [] };
  // Jika lebih dari satu match, jumlahnya tepat tetapi urutannya tidak diketahui.
  const results = [...Array(Math.max(0, Math.min(50, nl - ol - skipL))).fill('L'), ...Array(Math.max(0, Math.min(50, nw - ow - skipW))).fill('W')];
  if (!results.length) return { state, results };
  let seq = Number(state.auto?.seq) || 0;
  const log = [...(state.auto?.log || []), ...results.map(r => ({ seq: ++seq, r }))].slice(-200);
  return { state: { ...state, auto: { seq, log }, autoSeq: seq }, results };
}
 
const kazumiRefreshes = new Map();
async function refreshKazumi(user, force = false) {
  const { key, row } = await kazumiRowFor(user);
  const activeAccount = await activeMlbbFor(user);
  if (activeAccount && !row) throw Object.assign(new Error('Konfigurasi overlay akun belum tersedia. Buka tab Akun lalu hubungkan ulang akun aktif.'), { status:409 });
  if (activeAccount) {
    row.kazumi_game_id = activeAccount.game_id; row.kazumi_server_id = activeAccount.zone_id;
    row.kazumi_data = activeAccount.account_data; row.kazumi_synced_at = activeAccount.synced_at;
  }
  if (!row?.kazumi_data) throw Object.assign(new Error('Akun AF V1 belum dihubungkan.'), { status: 409 });
  syncSeconds = await getSyncSeconds();
  const now = Date.now(), lastSuccess = Date.parse(row.kazumi_synced_at || ''), lastAttempt = Date.parse(row.kazumi_last_attempt_at || '');
  if (Number.isFinite(lastAttempt) && now - lastAttempt < syncSeconds * 1000) return kazumiSnapshot(row, { cached: true });
  if (!force && Number.isFinite(lastSuccess) && now - lastSuccess < syncSeconds * 1000) return kazumiSnapshot(row, { cached: true });
  if (kazumiRefreshes.has(key)) return kazumiRefreshes.get(key);
  const task = (async () => {
    const attemptedAt = new Date().toISOString();
    const claimed = await run(t => {
      let query = t.update({ kazumi_last_attempt_at: attemptedAt }).eq('owner_key', key).eq('user_id', user.id);
      query = row.kazumi_last_attempt_at ? query.eq('kazumi_last_attempt_at', row.kazumi_last_attempt_at) : query.is('kazumi_last_attempt_at', null);
      return query.select('id');
    });
    if (!claimed.length) {
      const latest = await kazumiRowFor(user);
      return kazumiSnapshot(latest.row, { cached: true });
    }
    let data;
    try {
      data = await providers.fetchKazumi(row.kazumi_game_id, row.kazumi_server_id);
      data = reconcileKazumi(row.kazumi_data, data, providers.rankLevel);
    }
    catch (error) {
      await kazumiTelemetry(false, error);
      const message = String(error.message || 'AF V1 gagal mengambil data.').slice(0, 220);
      try {
        await run(t => t.update({ kazumi_last_error: message }).eq('owner_key', key).eq('user_id', user.id)
          .eq('kazumi_game_id', row.kazumi_game_id).eq('kazumi_server_id', row.kazumi_server_id)
          .eq('kazumi_last_attempt_at', attemptedAt));
      } catch (saveError) { console.error('AF V1 error status:', saveError.message); }
      const latest = await kazumiRowFor(user);
      return kazumiSnapshot(latest.row, { stale: true, error: message });
    }
    await kazumiTelemetry(true);
    const syncedAt = new Date().toISOString();
    const matchAnimation = kazumiMatchAnimation(row, row.kazumi_data, data);
    try {
      let updatedSessionStats = null, skipW = 0, skipL = 0, wasReset = false;
      if (activeAccount) {
        // Baca ulang: sesi bisa direset selama request ke provider.
        const freshAccount = await activeMlbbFor(user);
        const previousSession = freshAccount?.id === activeAccount.id ? freshAccount.session_stats : activeAccount.session_stats;
        // Reset saat request berjalan: match lama tidak boleh masuk sesi baru.
        wasReset = previousSession?.started_at !== activeAccount.session_stats?.started_at;
        const sessionStats = wasReset ? previousSession : applySessionDelta(previousSession, row.kazumi_data, data);
        skipW = (sessionStats?.used_w || 0) - (previousSession?.used_w || 0);
        skipL = (sessionStats?.used_l || 0) - (previousSession?.used_l || 0);
        updatedSessionStats = sessionStats;
        await runMlbb(t => t.update({
          account_data:{ ...data, game_id:row.kazumi_game_id, zone_id:row.kazumi_server_id },
          session_stats:sessionStats, synced_at:syncedAt, last_error:null
        }).eq('id',activeAccount.id).eq('user_id',user.id).eq('is_active',true));
      }
      const updateValues = {
        kazumi_data: { ...data, game_id: row.kazumi_game_id, zone_id: row.kazumi_server_id },
        kazumi_synced_at: syncedAt, kazumi_last_error: null
      };
      if (matchAnimation) updateValues.anim = matchAnimation;
      // Baca ulang state terbaru, pengaturan bisa berubah selama request provider.
      const fresh = (await kazumiRowFor(user)).row;
      if (fresh?.state) {
        const applied = applyKazumiMatches(fresh.state, row.kazumi_data, wasReset ? row.kazumi_data : data, skipW, skipL);
        if (updatedSessionStats) applied.state.sessionStats = updatedSessionStats;
        const rendered = renderOverlay(applied.state, data, applied.results);
        updateValues.state = rendered.state;
        updateValues.html = rendered.html;
      }
      const persisted = await run(t => t.update(updateValues).eq('owner_key', key).eq('user_id', user.id)
        .eq('kazumi_game_id', row.kazumi_game_id).eq('kazumi_server_id', row.kazumi_server_id)
        .eq('kazumi_last_attempt_at', attemptedAt).select('id'));
      if (!persisted.length) {
        const latest = await kazumiRowFor(user);
        return kazumiSnapshot(latest.row, { cached: true });
      }
    } catch (error) {
      console.error('AF V1 sync persistence:', error.message);
      return kazumiSnapshot(row, { stale: true, error: 'Data AF V1 berhasil diambil, tetapi penyimpanan belum berhasil. Data terakhir tetap digunakan.' });
    }
    const latest = await kazumiRowFor(user);
    const current = await activeMlbbFor(user);
    return kazumiSnapshot(latest.row, { refreshed:true, session_stats:current?.session_stats||null, active_account_id:current?.id||null });
  })();
  kazumiRefreshes.set(key, task);
  try { return await task; }
  finally { kazumiRefreshes.delete(key); }
}
 
 
// OBS Browser Source memicu sinkronisasi melalui overlay token, tanpa cookie sesi web.
async function refreshKazumiForOverlay(overlayId) {
  const rows = await run(t => t.select(
    'id,owner_key,user_id,kazumi_game_id,kazumi_server_id,kazumi_data,kazumi_synced_at,kazumi_last_attempt_at,kazumi_last_error'
  ).eq('overlay_id', overlayId).eq('is_active', true));
  const row = rows[0];
  if ((await providers.activeSource()) !== 'kazumi') return { connected: false, skipped: true, reason: 'AF V1 sedang tidak diaktifkan admin.' };
  if (!row || !row.kazumi_game_id || !row.kazumi_server_id) {
    return { connected: false, skipped: true, reason: 'AF V1 belum terhubung pada overlay ini.' };
  }
 
  let userId = row.user_id;
  // Backfill legacy row yang user_id-nya kosong dengan mencocokkan owner_key hash.
  // Ini membuat overlay lama bisa sinkron tanpa perlu membuka halaman Akun.
  if (!userId) {
    let from = 0;
    const pageSize = 1000;
    while (!userId) {
      const users = await runUsers(t => t.select('id').range(from, from + pageSize - 1));
      const match = (users || []).find(item => ownerKey(`user:${item.id}`) === row.owner_key);
      if (match) userId = match.id;
      if (!users || users.length < pageSize) break;
      from += pageSize;
    }
    if (userId) {
      await run(t => t.update({ user_id: userId }).eq('id', row.id).is('user_id', null));
    }
  }
  if (!userId) {
    throw Object.assign(new Error('Overlay belum tertaut ke akun pengguna. Buka halaman Akun sekali untuk memperbaiki tautan akun lama.'), { status: 409 });
  }
  return refreshKazumi({ id: userId }, false);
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
    if (await ownRoutes.handle(req, res, action, jar, method)) return;
    if (await require('../_panel').handle(req, res, action, method)) return;
    if (await require('../_email').handle(req, res, action, method)) return;
    if (await require('../_profile').handle(req, res, action, method)) return;
    if (await require('../_trial').handle(req, res, action, method)) return;
    if (await require('../_orders').handle(req, res, action, method)) return;
 
    if (action === 'plan' && method === 'GET') {
      const user = who(req);
      if (!user) return json(res, 401, { error: 'Masuk dulu.' });
      return json(res, 200, await require('../_premium').access(user.id));
    }

    if (action === 'provider-mode' && method === 'GET') {
      const cfg = await readConfig();
      return json(res, 200, { mode: cfg.mode, provider: await providers.activeSource() });
    }
 
    if (action === 'kazumi-status' && method === 'GET') {
      const user = who(req);
      if (!user) return json(res, 401, { error: 'Masuk ke akun pengguna untuk melihat koneksi AF V1.' });
      const { row } = await kazumiRowFor(user);
      const [accountsList, active] = await Promise.all([mlbbAccountsFor(user), activeMlbbFor(user)]);
      // The normalized table is authoritative for active AF V1 identity.
      if (active && row && (row.kazumi_game_id !== active.game_id || row.kazumi_server_id !== active.zone_id)) {
        await run(t => t.update({ kazumi_game_id:active.game_id, kazumi_server_id:active.zone_id, kazumi_data:active.account_data, kazumi_synced_at:active.synced_at, kazumi_last_error:active.last_error }).eq('owner_key', ownerKey(`user:${user.id}`)).eq('user_id', user.id));
      }
      const current = active || null;
      return json(res, 200, kazumiSnapshot(current ? { ...row, kazumi_data:current.account_data, kazumi_game_id:current.game_id, kazumi_server_id:current.zone_id, kazumi_synced_at:current.synced_at, kazumi_last_error:current.last_error } : row, { session_stats:current?.session_stats || null, active_account_id:current?.id || null, accounts:accountsList.map(a=>({id:a.id,game_id:a.game_id,zone_id:a.zone_id,name:a.account_data?.name||'Akun MLBB',rank:a.account_data?.rank||'',is_active:a.is_active,session_stats:a.session_stats||{}})) }));
    }
 
    if (action === 'kazumi-accounts' && method === 'GET') {
      const user = who(req);
      if (!user) return json(res, 401, { error:'Masuk untuk mengelola akun MLBB.' });
      const rows = await mlbbAccountsFor(user);
      return json(res, 200, { accounts:rows.map(a=>({id:a.id,game_id:a.game_id,zone_id:a.zone_id,name:a.account_data?.name||'Akun MLBB',rank:a.account_data?.rank||'',is_active:a.is_active,session_stats:a.session_stats||{}})) });
    }
 
    if (action === 'account' && method === 'GET') {
      try {
        const key = ownerFor(req, res, false);
        const rows = key ? await run(t => t.select('game_id,server_id').eq('owner_key', key)) : [];
        const row = rows[0] || {};
        // AF V2 selalu butuh login OTP. AF V1 punya jalur sendiri (kazumi-*).
        if (!jwt) return json(res, 200, { connected: false });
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
 
    if (['kazumi-account', 'kazumi-switch', 'kazumi-refresh'].includes(action) && (await providers.activeSource()) !== 'kazumi') {
      return json(res, 409, { error: 'Sumber data sudah diganti admin. Muat ulang halaman.' });
    }
    if (action === 'kazumi-switch') {
      const user = who(req); if (!user) return json(res,401,{error:'Masuk untuk mengganti akun.'});
      const id = String(body.account_id||''); if (!/^[0-9a-f-]{36}$/i.test(id)) return json(res,400,{error:'ID akun tidak valid.'});
      const found = await runMlbb(t=>t.select('id,game_id,zone_id,account_data,session_stats,synced_at,last_error').eq('id',id).eq('user_id',user.id).limit(1));
      const target=found[0]; if(!target) return json(res,404,{error:'Akun tidak ditemukan.'});
      await runMlbb(t=>t.update({is_active:false}).eq('user_id',user.id).eq('is_active',true));
      await runMlbb(t=>t.update({is_active:true}).eq('id',id).eq('user_id',user.id));
      const key=ownerKey(`user:${user.id}`); const rows=await run(t=>t.select('overlay_id').eq('owner_key',key));
      const vals={user_id:user.id,is_active:true,kazumi_game_id:target.game_id,kazumi_server_id:target.zone_id,kazumi_data:target.account_data,kazumi_synced_at:target.synced_at,kazumi_last_attempt_at:null,kazumi_last_error:target.last_error};
      if(rows.length) await run(t=>t.update(vals).eq('owner_key',key)); else await run(t=>t.insert({owner_key:key,...vals}));
      return json(res,200,{ok:true,connected:true,account_id:id});
    }
 
    if (action === 'kazumi-remove') {
      const user=who(req); if(!user) return json(res,401,{error:'Masuk untuk menghapus akun.'});
      const id=String(body.account_id||''); if(!/^[0-9a-f-]{36}$/i.test(id)) return json(res,400,{error:'ID akun tidak valid.'});
      const found=await runMlbb(t=>t.select('id,is_active').eq('id',id).eq('user_id',user.id).limit(1));
      if(!found.length) return json(res,404,{error:'Akun tidak ditemukan.'});
      if(found[0].is_active) return json(res,409,{error:'Pindah ke akun lain sebelum menghapus akun aktif.'});
      await runMlbb(t=>t.delete().eq('id',id).eq('user_id',user.id));
      return json(res,200,{ok:true});
    }
 
    if (action === 'kazumi-session-reset') {
      const user=who(req); if(!user) return json(res,401,{error:'Masuk untuk reset sesi.'});
      const active=await activeMlbbFor(user); if(!active) return json(res,409,{error:'Belum ada akun MLBB aktif.'});
      let a=active.account_data||{}; const now=new Date().toISOString();
      // Ambil angka terbaru dulu, supaya match sebelum reset tidak masuk ke sesi baru.
      try {
        const latest=reconcileKazumi(a, await providers.fetchKazumi(active.game_id, active.zone_id), providers.rankLevel);
        a={ ...latest, game_id:active.game_id, zone_id:active.zone_id };
      } catch (error) { console.error('Reset sesi, provider gagal:', error.message); }
      const session=resetSessionStats(a,now);
      let auto_seq=0;
      await runMlbb(t=>t.update({session_stats:session, account_data:a}).eq('id',active.id).eq('user_id',user.id).eq('is_active',true));
      // Render ulang overlay OBS di server, tidak menunggu browser.
      const {key,row}=await kazumiRowFor(user);
      if (row) {
        const values={ kazumi_data:a };
        if (row.state) {
          const seq=Number(row.state.auto?.seq)||0;
          auto_seq=seq;
          const rendered=renderOverlay({ ...row.state, m:[], autoSeq:seq, sessionStats:session }, a, []);
          values.state=rendered.state; values.html=rendered.html;
        }
        await run(t=>t.update(values).eq('owner_key',key).eq('user_id',user.id));
      }
      return json(res,200,{ok:true,session_stats:session,account_id:active.id,auto_seq});
    }
 
    if (action === 'kazumi-account') {
      const user = who(req);
      if (!user) return json(res, 401, { error: 'Masuk ke akun pengguna untuk menghubungkan AF V1.' });
      const { roleId, zoneId } = inputIds(body);
      const { key } = await kazumiRowFor(user);
      // Batasi maksimal dua akun unik per pengguna. Re-sync akun yang sudah
      // tersimpan tetap diizinkan dan tidak dihitung sebagai akun baru.
      const [existingAccount, accountRows] = await Promise.all([
        runMlbb(t => t.select('id').eq('user_id', user.id).eq('game_id', roleId).eq('zone_id', zoneId).limit(1)),
        mlbbAccountsFor(user)
      ]);
      if (!existingAccount.length && accountRows.length >= (await require('../_premium').access(user.id)).slots) {
        return json(res, 409, { error: 'Slot akun MLBB penuh. Hapus salah satu akun tersimpan sebelum menambahkan akun baru.' });
      }
      let data;
      try {
        data = await providers.fetchKazumi(roleId, zoneId);
      } catch (error) {
        await kazumiTelemetry(false, error);
        return json(res, 502, { error: error.message || 'AF V1 gagal mengambil data. Data akun sebelumnya tetap tersimpan.' });
      }
      await kazumiTelemetry(true);
      const syncedAt = new Date().toISOString();
      const result = await saveKazumi(user, key, roleId, zoneId, data, syncedAt);
      const list = await mlbbAccountsFor(user);
      return json(res, 200, { ...result, accounts:list.map(a=>({id:a.id,game_id:a.game_id,zone_id:a.zone_id,name:a.account_data?.name||'Akun MLBB',rank:a.account_data?.rank||'',is_active:a.is_active,session_stats:a.session_stats||{}})), error:null });
    }
 
    if (action === 'kazumi-refresh') {
      const user = who(req);
      if (!user) return json(res, 401, { error: 'Masuk ke akun pengguna untuk menyinkronkan AF V1.' });
      return json(res, 200, await refreshKazumi(user, body.force === true));
    }
 
    if (action === 'kazumi-disconnect') {
      const user = who(req);
      if (!user) return json(res, 401, { error: 'Masuk ke akun pengguna untuk memutuskan AF V1.' });
      const { key, row } = await kazumiRowFor(user);
      await runMlbb(t => t.update({ is_active:false }).eq('user_id',user.id).eq('is_active',true));
      if (row) await run(t => t.update({
        kazumi_game_id: null, kazumi_server_id: null, kazumi_data: null,
        kazumi_synced_at: null, kazumi_last_attempt_at: null, kazumi_last_error: null
      }).eq('owner_key', key).eq('user_id', user.id));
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
      const user = who(req);
      const userRef = user ? { user_id: user.id } : {};
      if (action === 'new-link') {
        await save({ owner_key, ...userRef, overlay_id: newToken() });
        return json(res, 200, { ok: true });
      }
      const values = toRow(body);
      if (user) {
        const plan = await require('../_premium').access(user.id);
        if (!plan.premium) {
          const saved = await run(t => t.select('state').eq('owner_key', owner_key));
          require('../_premium').checkSave(values, saved[0]?.state);
        }
      }
      let auto = null;
      if (user && values.state && (await providers.activeSource()) === 'kazumi') {
        const { row } = await kazumiRowFor(user);
        // Hitungan WIN/LOSE/streak otomatis milik server; browser hanya boleh mengubah hitungan manual.
        const activeNow = row?.kazumi_data ? await activeMlbbFor(user) : null;
        if (activeNow?.session_stats) {
          const mine = values.state.sessionStats || {};
          values.state.sessionStats = mergeManual(activeNow.session_stats, mine);
        }
        if (row?.kazumi_data) {
          // Gabungkan match yang dicatat server tetapi belum diketahui browser ini.
          auto = row.state?.auto || { seq: 0, log: [] };
          const seen = Number(values.state.autoSeq) || 0;
          const missed = auto.log.filter(x => x.seq > seen).map(x => x.r);
          const rendered = renderOverlay({ ...values.state, auto, autoSeq: auto.seq }, row.kazumi_data, missed);
          values.state = rendered.state;
          values.html = rendered.html;
        }
        if (values.state.sessionStats && typeof values.state.sessionStats === 'object') {
          const active = await activeMlbbFor(user);
          if (active) {
            const current = active.session_stats && typeof active.session_stats === 'object' ? active.session_stats : {};
            await runMlbb(t => t.update({ session_stats:{ ...current, manual_win:Math.max(0,Math.floor(Number(values.state.sessionStats.manual_win)||0)), manual_lose:Math.max(0,Math.floor(Number(values.state.sessionStats.manual_lose)||0)), manual_results:Array.isArray(values.state.sessionStats.manual_results)?values.state.sessionStats.manual_results.filter(v=>v==='W'||v==='L').slice(-10):[] } }).eq('id',active.id).eq('user_id',user.id).eq('is_active',true));
          }
        }
      }
      const { overlay_id } = await save({ ...values, owner_key, ...userRef });
      return json(res, 200, { path: `/api/overlay/${overlay_id}`, auto });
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
 
// Dipakai endpoint overlay OBS untuk menyegarkan AF V1 tanpa halaman Akun terbuka.
module.exports.refreshKazumiForUser = user => refreshKazumi(user, false);
module.exports.refreshKazumiForOverlay = overlayId => refreshKazumiForOverlay(overlayId);
 
