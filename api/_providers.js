const { run } = require('./_db');

const DEFAULTS = {
  mode: 'auto',                 // auto | manual
  selected: 'rone',             // rone | kazumi (manual mode)
  active: 'rone',
  preferred: 'rone',
  failThreshold: 3,
  cooldownSeconds: 120,
  providers: {
    rone: { enabled: true, consecutiveFailures: 0, totalSuccess: 0, totalErrors: 0, personalSuccess: 0, personalErrors: 0, lastStatus: 'unknown', lastError: null, lastSuccessAt: null, lastErrorAt: null, cooldownUntil: null },
    kazumi: { enabled: true, consecutiveFailures: 0, totalSuccess: 0, totalErrors: 0, personalSuccess: 0, personalErrors: 0, lastStatus: 'not_configured', lastError: 'URL API AF V1 belum dikonfigurasi.', lastSuccessAt: null, lastErrorAt: null, cooldownUntil: null }
  },
  logs: []
};
const clone = v => JSON.parse(JSON.stringify(v));
const clamp = (n, min, max, fallback) => Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Math.floor(Number(n)))) : fallback;

async function getGlobalState() {
  const rows = await run(t => t.select('state').eq('owner_key', '__settings__'));
  return rows[0]?.state || {};
}
async function readConfig() {
  const state = await getGlobalState();
  const saved = state.apiProviders || {};
  const cfg = { ...clone(DEFAULTS), ...saved };
  cfg.providers = { ...clone(DEFAULTS.providers), ...(saved.providers || {}) };
  for (const id of ['rone', 'kazumi']) cfg.providers[id] = { ...clone(DEFAULTS.providers[id]), ...(saved.providers?.[id] || {}) };
  cfg.logs = Array.isArray(saved.logs) ? saved.logs.slice(0, 40) : [];
  cfg.failThreshold = clamp(cfg.failThreshold, 1, 10, 3);
  cfg.cooldownSeconds = clamp(cfg.cooldownSeconds, 30, 3600, 120);
  if (!process.env.KAZUMI_API_URL) {
    cfg.providers.kazumi.lastStatus = 'not_configured';
    cfg.providers.kazumi.lastError = 'URL API AF V1 belum dikonfigurasi.';
  }
  return cfg;
}
async function writeConfig(cfg) {
  const state = await getGlobalState();
  state.apiProviders = cfg;
  await run(t => t.upsert({ owner_key: '__settings__', is_active: false, state }, { onConflict: 'owner_key' }));
  return cfg;
}
function publicConfig(cfg) {
  return {
    mode: cfg.mode, selected: cfg.selected, active: cfg.active,
    preferred: cfg.preferred, failThreshold: cfg.failThreshold,
    cooldownSeconds: cfg.cooldownSeconds,
    providers: Object.fromEntries(['rone', 'kazumi'].map(id => [id, {
      ...cfg.providers[id], configured: id === 'rone' || !!process.env.KAZUMI_API_URL,
      endpoint: id === 'kazumi' ? (process.env.KAZUMI_API_URL ? 'AF V1 service configured' : 'Belum dikonfigurasi') : 'AF V2'
    }])),
    logs: cfg.logs.slice(0, 25)
  };
}
async function updateConfig(input) {
  const cfg = await readConfig();
  if (!['auto', 'manual'].includes(input.mode)) throw Object.assign(new Error('Mode API tidak valid.'), { status: 400 });
  if (!['rone', 'kazumi', 'own'].includes(input.selected)) throw Object.assign(new Error('Provider tidak valid.'), { status: 400 });
  if (input.selected === 'kazumi' && !process.env.KAZUMI_API_URL) throw Object.assign(new Error('AF V1 belum dikonfigurasi. Isi URL API AF V1 terlebih dahulu.'), { status: 400 });
  // API Own tidak ikut failover, jadi selalu manual.
  cfg.mode = input.selected === 'own' ? 'manual' : input.mode;
  cfg.selected = input.selected;
  cfg.preferred = input.selected;
  cfg.failThreshold = clamp(input.failThreshold, 1, 10, cfg.failThreshold);
  cfg.cooldownSeconds = clamp(input.cooldownSeconds, 30, 3600, cfg.cooldownSeconds);
  cfg.active = cfg.selected;
  await writeConfig(cfg);
  return publicConfig(cfg);
}
// Sumber data akun yang sedang berlaku untuk semua pengguna (diatur admin).
async function activeSource() {
  const cfg = await readConfig();
  if (cfg.mode === 'manual') return cfg.selected;
  const until = cfg.providers[cfg.preferred]?.cooldownUntil;
  return until && Date.now() >= Date.parse(until) ? cfg.preferred : cfg.active;
}
async function report(provider, ok, error, options = {}) {
  const cfg = await readConfig();
  const p = cfg.providers[provider];
  if (!p) return;
  const now = Date.now();
  const personal = options.scope === 'personal';
  if (personal) {
    const key = ok ? 'personalSuccess' : 'personalErrors';
    p[key] = (p[key] || 0) + 1;
  } else if (ok) {
    p.consecutiveFailures = 0;
    p.totalSuccess = (p.totalSuccess || 0) + 1;
    p.lastStatus = 'online'; p.lastError = null; p.lastSuccessAt = new Date(now).toISOString();
  } else {
    p.consecutiveFailures = (p.consecutiveFailures || 0) + 1;
    p.totalErrors = (p.totalErrors || 0) + 1;
    p.lastStatus = 'degraded'; p.lastError = String(error?.message || error || 'Provider error').slice(0, 220);
    p.lastErrorAt = new Date(now).toISOString();
    if (!personal && cfg.mode === 'auto' && cfg.active === provider && p.consecutiveFailures >= cfg.failThreshold) {
      const other = provider === 'rone' ? 'kazumi' : 'rone';
      if (other === 'rone' || process.env.KAZUMI_API_URL) {
        cfg.active = other;
        p.cooldownUntil = new Date(now + cfg.cooldownSeconds * 1000).toISOString();
      }
    }
  }
  cfg.logs.unshift({ at: new Date(now).toISOString(), provider, result: ok ? 'success' : 'error', message: personal ? (ok ? 'Sinkronisasi akun AF V1 berhasil' : String(error?.message || error || 'Sinkronisasi akun AF V1 gagal').slice(0, 220)) : ok ? 'Request berhasil' : p.lastError, action: personal ? 'Sinkronisasi akun pengguna' : !ok && cfg.active !== provider ? `Failover ke ${cfg.active}` : null });
  cfg.logs = cfg.logs.slice(0, 40);
  await writeConfig(cfg);
}
function kazumiMessage(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(kazumiMessage).filter(Boolean).join(', ');
  for (const key of ['message', 'error', 'detail', 'reason', 'description', 'msg']) {
    if (value[key] != null) {
      const message = kazumiMessage(value[key]);
      if (message) return message;
    }
  }
  try { return JSON.stringify(value); } catch { return 'Respons AF V1 tidak dapat dibaca.'; }
}

function normalizeKazumi(payload) {
  const invalid = () => { throw new Error('Respons AF V1 belum berisi rank akun yang dikenali. Periksa format respons endpoint /api/data.'); };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) invalid();

  // API dapat membungkus profil di dalam data/result/player/account.
  const queue = [payload], seen = new Set();
  let profile = null, rankValue = null;
  const wrappers = ['data', 'result', 'profile', 'player', 'account', 'user', 'stats', 'ranked', 'rank_info', 'rankInfo'];
  const rankKeys = ['rank', 'rank_name', 'rankName', 'rank_tier', 'rankTier', 'tier', 'tier_name', 'tierName', 'current_rank', 'currentRank'];
  while (queue.length && seen.size < 30) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || Array.isArray(current) || seen.has(current)) continue;
    seen.add(current);
    for (const key of rankKeys) {
      const candidate = current[key];
      if (typeof candidate === 'string' && candidate.trim()) { profile = current; rankValue = candidate.trim(); break; }
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        const label = candidate.name ?? candidate.label ?? candidate.title ?? candidate.value ?? candidate.rank ?? candidate.tier;
        if (typeof label === 'string' && label.trim()) { profile = current; rankValue = label.trim(); break; }
      }
    }
    if (profile) break;
    for (const key of wrappers) if (current[key] && typeof current[key] === 'object') queue.push(current[key]);
  }
  if (!profile || !rankValue) {
    const message = kazumiMessage(payload.error || payload.message || payload.msg);
    if (message) throw new Error(message.slice(0, 220));
    invalid();
  }

  const find = keys => {
    for (const key of keys) if (profile[key] !== undefined && profile[key] !== null && profile[key] !== '') return profile[key];
    return undefined;
  };
  const out = { rank: rankValue.slice(0, 100) };
  const text = (value, key) => {
    if (value === undefined || value === null || value === '') return;
    if (typeof value === 'object') value = value.name ?? value.label ?? value.title ?? value.value;
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const result = String(value).trim();
    if (result && result.length <= 100) out[key] = result;
  };
  const metric = (value, key, max = 100000000) => {
    if (value === undefined || value === null || value === '') return;
    if (typeof value === 'object') value = value.value ?? value.count ?? value.total;
    if (!(typeof value === 'number' || typeof value === 'string') || !/^\d+(?:\.\d+)?$/.test(String(value).trim())) return;
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0 && n <= max) out[key] = n;
  };
  text(find(['name', 'username', 'nickname', 'nickName', 'player_name', 'playerName']), 'name');
  text(find(['division', 'rank_division', 'rankDivision', 'sub_rank', 'subRank']), 'division');
  metric(find(['stars', 'star', 'star_count', 'starCount', 'rank_star', 'rankStar', 'rank_stars', 'rankStars']), 'stars');
  if (out.stars === undefined) metric(find(['points', 'point', 'score', 'rank_points', 'rankPoints']), 'points');
  metric(find(['win', 'wins', 'win_count', 'winCount']), 'win');
  metric(find(['lose', 'loss', 'losses', 'lose_count', 'loseCount']), 'lose');
  metric(find(['wr', 'win_rate', 'winRate', 'winrate']), 'wr', 100);
  return out;
}

async function fetchKazumi(roleId, zoneId) {
  const base = String(process.env.KAZUMI_API_URL || '').replace(/\/+$/, '');
  if (!base) throw new Error('AF V1 belum dikonfigurasi.');
  const url = new URL(base + '/api/data');
  url.searchParams.set('id', String(roleId));
  url.searchParams.set('server', String(zoneId));
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); }
  catch { throw new Error(`AF V1 mengirim respons bukan JSON (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(kazumiMessage(data?.error ?? data?.message ?? data?.msg) || `AF V1 HTTP ${response.status}`);
  if (data?.success === false || data?.ok === false) throw new Error(kazumiMessage(data.error ?? data.message ?? data.msg) || 'AF V1 gagal mengambil data akun.');
  return normalizeKazumi(data);
}
function rankLevel(data) {
  const rank = String(data.rank || '').toLowerCase();
  const division = String(data.division || '').toUpperCase();
  const divisions = {
    warrior: { III: 1, II: 5, I: 8 }, elite: { III: 11, II: 16, I: 21 },
    master: { IV: 26, III: 31, II: 36, I: 41 },
    grandmaster: { V: 46, IV: 52, III: 58, II: 64, I: 70 },
    epic: { V: 76, IV: 82, III: 88, II: 94, I: 100 },
    legend: { V: 106, IV: 112, III: 118, II: 124, I: 130 }
  };
  const base = { mythic: 136, 'mythical honor': 161, 'mythical glory': 186, 'mythical immortal': 236 };
  if (divisions[rank]) return (divisions[rank][division] || Object.values(divisions[rank])[0]) + Math.max(0, Number(data.stars || 0));
  const start = base[rank] || 136;
  const value = Number(data.stars ?? data.points ?? 0);
  const n = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return n >= start - 136 ? 136 + n : start + n;
}
async function safeReport(provider, ok, error) { try { await report(provider, ok, error); } catch (e) { console.error('Provider telemetry:', e.message); } }

async function accountWithProvider({ jwt, roleId, zoneId, roneAccount }) {
  const cfg = await readConfig();
  if (cfg.mode === 'auto' && cfg.active !== cfg.preferred) {
    const primary = cfg.providers[cfg.preferred];
    if (primary?.cooldownUntil && Date.now() >= Date.parse(primary.cooldownUntil)) {
      cfg.active = cfg.preferred; primary.cooldownUntil = null; await writeConfig(cfg);
    }
  }
  const preferred = cfg.mode === 'manual' ? cfg.selected : cfg.active;
  const runKazumi = async () => {
    const data = await fetchKazumi(roleId, zoneId);
    await safeReport('kazumi', true);
    return {
      connected: true, provider: 'kazumi',
      info: { name: 'Data dari AF V1', rank_level: rankLevel(data), rank_name: data.rank, win: Number(data.win || 0), lose: Number(data.lose || 0), win_rate: Number(data.wr || 0) },
      matches: [], providerStats: data
    };
  };
  const runRone = async () => {
    try { const result = await roneAccount(jwt); await safeReport('rone', true); return { ...result, provider: 'rone' }; }
    catch (e) { if (!e.authExpired && !e.noRetry) await safeReport('rone', false, e); throw e; }
  };
  if (preferred === 'kazumi' && roleId && zoneId) {
    try { return await runKazumi(); }
    catch (e) {
      await safeReport('kazumi', false, e);
      const latest = await readConfig();
      if (latest.mode === 'auto' && latest.active === 'rone') return runRone();
      throw e;
    }
  }
  try { return await runRone(); }
  catch (e) {
    const latest = await readConfig();
    if (latest.mode === 'auto' && latest.active === 'kazumi' && roleId && zoneId && process.env.KAZUMI_API_URL) return runKazumi();
    throw e;
  }
}

async function resetConfig() {
  const cfg = await readConfig();
  cfg.mode = 'auto'; cfg.selected = 'rone'; cfg.active = cfg.preferred = 'rone';
  for (const id of ['rone', 'kazumi']) {
    cfg.providers[id].consecutiveFailures = 0;
    cfg.providers[id].lastStatus = id === 'kazumi' && !process.env.KAZUMI_API_URL ? 'not_configured' : 'unknown';
    cfg.providers[id].lastError = id === 'kazumi' && !process.env.KAZUMI_API_URL ? 'URL API AF V1 belum dikonfigurasi.' : null;
    cfg.providers[id].cooldownUntil = null;
  }
  cfg.logs.unshift({ at: new Date().toISOString(), provider: 'system', result: 'info', message: 'Status provider direset oleh admin.' });
  cfg.logs = cfg.logs.slice(0, 40);
  await writeConfig(cfg);
  return publicConfig(cfg);
}

module.exports = { accountWithProvider, activeSource, fetchKazumi, normalizeKazumi, publicConfig, rankLevel, readConfig, report, resetConfig, updateConfig };
