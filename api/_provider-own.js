// Adapter MLBB API Own. Terpisah dari AF V2: tidak ada fallback silang dan tidak ada retry.
const BASE = () => String(process.env.MLBB_OWN_URL || 'https://mlbb-api-own-drab.vercel.app/api/user').replace(/\/+$/, '');
const DEFAULT_SID = 40;

async function call(path, { body, jwt } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  let response, text;
  try {
    response = await fetch(BASE() + path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    text = (await response.text()).replace(/"bid":\s*(\d+)/g, '"bid":"$1"');
  } catch { throw new Error('MLBB API Own tidak merespons.'); }
  let p = null;
  try { p = JSON.parse(text); } catch {}
  let detail = p && [p.msg, p.message, p.detail, p.error].find(v => typeof v === 'string');
  // 422 (validasi): tampilkan endpoint dan field yang ditolak, tanpa nilai yang dikirim.
  if (response.status === 422) {
    const fields = Array.isArray(p?.detail) ? p.detail.map(d => `${[].concat(d.loc || []).join('.')}: ${d.msg}`).join('; ') : detail;
    detail = `HTTP 422 di ${path.split('?')[0]} (${fields || 'tanpa rincian'})`.slice(0, 300);
  }
  if (response.status === 401) throw Object.assign(new Error(detail || 'Sesi MLBB API Own berakhir. Login OTP lagi.'), { authExpired: true });
  if (!response.ok || !p || p.success === false || (p.code !== undefined && p.code !== 0)) throw new Error(detail || `MLBB API Own HTTP ${response.status}`);
  return p.data !== undefined ? p.data : p;
}

const sendVc = (role_id, zone_id) => call('/auth/send-vc', { body: { role_id, zone_id } });
async function login(role_id, zone_id, vc) {
  const d = await call('/auth/login', { body: { role_id, zone_id, vc: String(vc) } });
  const token = d && (d.jwt || d.token || d.access_token);
  if (typeof token !== 'string' || !token) throw new Error('Login MLBB API Own tidak mengembalikan token.');
  return token;
}
const info = (jwt, role_id, zone_id) => call('/info', { body: { role_id, zone_id }, jwt });
const stats = jwt => call('/stats', { jwt });
const season = (jwt, sid = DEFAULT_SID) => call(`/season?sid=${sid}`, { jwt });
const matches = (jwt, sid = DEFAULT_SID) => call(`/matches?sid=${sid}&limit=10`, { jwt });
const match = (jwt, bid, sid = DEFAULT_SID) => call(`/matches/${bid}?sid=${sid}`, { jwt });
const heroes = (jwt, sid = DEFAULT_SID) => call(`/heroes/frequent?sid=${sid}&limit=15`, { jwt });

async function latestSid(jwt) {
  const d = await season(jwt);
  const ids = (Array.isArray(d?.sids) ? d.sids : []).map(Number).filter(Number.isFinite);
  return ids.length ? Math.max(...ids) : DEFAULT_SID;
}

// Bentuk keluaran sama dengan AF V2: { connected, info, matches }
function normalize(rawInfo, rawMatches) {
  const i = rawInfo?.info || rawInfo?.profile || rawInfo || {};
  if (i.rank_level === undefined) throw new Error('Respons /info MLBB API Own tidak berisi rank_level.');
  const list = Array.isArray(rawMatches) ? rawMatches : rawMatches?.result || rawMatches?.matches || [];
  return {
    connected: true, provider: 'own',
    info: { ...i, name: i.name ?? i.nickname, rank_level: Number(i.rank_level) },
    matches: list.filter(m => (m.bid_s || m.bid) && m.res !== undefined)
  };
}

async function account(jwt, roleId, zoneId) {
  const rawInfo = await info(jwt, roleId, zoneId);
  const rawMatches = await matches(jwt, await latestSid(jwt));
  return normalize(rawInfo, rawMatches);
}

module.exports = { account, heroes, info, login, match, matches, normalize, season, sendVc, stats };
