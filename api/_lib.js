const crypto = require('node:crypto');

const API_BASES = [
  'https://arena.fastapicloud.dev/api/user',
  'https://arena.rone.dev/api/user'
];
const USER_AGENT = 'ARENAFLOW/1.0 (+https://github.com/hanzzwota/arenaflow-vip-4)';
const COOKIE_JWT = 'af_jwt';
const COOKIE_SID = 'af_sid';
const SESSION_TTL = 60 * 60 * 24 * 365;

function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(data));
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    try { out[key] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
  }
  return out;
}

function setCookie(res, name, value, maxAge) {
  const current = res.getHeader('Set-Cookie');
  const list = current ? (Array.isArray(current) ? current : [current]) : [];
  const age = maxAge === undefined ? SESSION_TTL : maxAge;
  list.push(`${name}=${encodeURIComponent(value)}; Path=/api/local; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`);
  res.setHeader('Set-Cookie', list);
}

function clearCookie(res, name) {
  const current = res.getHeader('Set-Cookie');
  const list = current ? (Array.isArray(current) ? current : [current]) : [];
  list.push(`${name}=; Path=/api/local; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
  res.setHeader('Set-Cookie', list);
}

function ensureSid(req, res) {
  const current = cookies(req)[COOKIE_SID];
  if (current && /^[a-f0-9]{48}$/.test(current)) {
    setCookie(res, COOKIE_SID, current); // perpanjang masa berlaku
    return current;
  }
  const sid = crypto.randomBytes(24).toString('hex');
  setCookie(res, COOKIE_SID, sid);
  return sid;
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const source = new URL(origin);
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return source.host.toLowerCase() === host.toLowerCase();
  } catch { return false; }
}

let goodBase; // server yang terakhir berhasil dicoba duluan
async function rone(path, body, jwt) {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT
  };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  let lastError;
  for (const base of [...new Set([goodBase || API_BASES[0], ...API_BASES])]) {
    try {
      const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(body === undefined ? 5000 : 12000)
      });
      const text = (await response.text()).replace(/"bid":\s*(\d+)/g, '"bid":"$1"');
      let payload = {};
      try { payload = JSON.parse(text); } catch {}
      if (response.status === 401) {
        const error = new Error(payload.msg || payload.message || 'Sesi akun berakhir. Sambungkan ulang akun.');
        error.authExpired = true;
        error.noRetry = true;
        throw error;
      }
      if ([403, 500, 502, 503, 504].includes(response.status)) {
        lastError = new Error(payload.msg || payload.message || `API sementara tidak tersedia (${response.status})`);
        continue;
      }
      if (!response.ok || payload.code !== 0) {
        const error = new Error(payload.msg || payload.message || `API menolak permintaan (${response.status})`);
        error.noRetry = true;
        throw error;
      }
      goodBase = base;
      return payload.data;
    } catch (error) {
      if (error.noRetry) throw error;
      lastError = error;
    }
  }
  throw lastError || new Error('API AF V2 tidak merespons. Coba lagi beberapa saat.');
}

module.exports = {
  API_BASES, COOKIE_JWT, COOKIE_SID, SESSION_TTL,
  checkOrigin, clearCookie, cookies, ensureSid, json, rone, setCookie
};
