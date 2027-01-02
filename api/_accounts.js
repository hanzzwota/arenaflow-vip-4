const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { cookies, json, setCookie, clearCookie } = require('./_lib');
const { runUsers } = require('./_db');

const derive = promisify(crypto.scrypt);
const COOKIE = 'af_user';
const TTL = 60 * 60 * 24 * 30;
const OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const USERNAME = /^[a-z0-9_]{3,24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function secret() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw Object.assign(new Error('Sesi akun belum dikonfigurasi.'), { status: 503 });
  return key;
}
function signature(text) {
  return crypto.createHmac('sha256', secret()).update(text).digest('hex');
}
function safeEqualHex(a, b) {
  try {
    const aa = Buffer.from(a, 'hex'), bb = Buffer.from(b, 'hex');
    return aa.length === 32 && bb.length === 32 && crypto.timingSafeEqual(aa, bb);
  } catch { return false; }
}
function currentUser(req) {
  try {
    const [id, exp, sig, extra] = String(cookies(req)[COOKIE] || '').split('.');
    if (extra !== undefined || !UUID.test(id || '') || !/^\d{13}$/.test(exp || '') || Number(exp) <= Date.now()) return null;
    return safeEqualHex(sig || '', signature(`${id}.${exp}`)) ? { id } : null;
  } catch { return null; }
}
function issue(res, id) {
  const exp = String(Date.now() + TTL * 1000);
  setCookie(res, COOKIE, `${id}.${exp}.${signature(`${id}.${exp}`)}`, TTL);
}
async function passwordHash(password) {
  const salt = crypto.randomBytes(16);
  const hash = await derive(password, salt, 64, OPTIONS);
  return `scrypt$${OPTIONS.N}$${OPTIONS.r}$${OPTIONS.p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}
async function passwordMatches(password, encoded) {
  const parts = String(encoded || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || Number(parts[1]) !== OPTIONS.N || Number(parts[2]) !== OPTIONS.r || Number(parts[3]) !== OPTIONS.p) return false;
  try {
    const salt = Buffer.from(parts[4], 'base64url'), expected = Buffer.from(parts[5], 'base64url');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = await derive(password, salt, 64, OPTIONS);
    return crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}
function cleanUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}
async function register(req, res, body) {
  const username = cleanUsername(body.username);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!USERNAME.test(username)) return json(res, 400, { error: 'Username harus 3–24 karakter: huruf, angka, atau garis bawah.' });
  if (password.length < 8 || password.length > 128) return json(res, 400, { error: 'Password harus 8–128 karakter.' });
  try {
    const password_hash = await passwordHash(password);
    const user = await runUsers(t => t.insert({ username, password_hash }).select('id,username').single());
    issue(res, user.id);
    return json(res, 201, { ok: true, user: { username: user.username } });
  } catch (error) {
    if (error.status === 409) return json(res, 409, { error: 'Username sudah dipakai. Pilih username lain.' });
    throw error;
  }
}
async function login(req, res, body) {
  const username = cleanUsername(body.username);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!USERNAME.test(username) || password.length > 128) {
    await derive(password.slice(0, 128), Buffer.alloc(16), 64, OPTIONS);
    await new Promise(done => setTimeout(done, 700));
    return json(res, 401, { error: 'Username atau password salah.' });
  }
  const user = await runUsers(t => t.select('id,username,password_hash').eq('username', username).maybeSingle());
  const valid = user ? await passwordMatches(password, user.password_hash) : await derive(password.slice(0, 128), Buffer.alloc(16), 64, OPTIONS).then(() => false);
  if (!valid) {
    await new Promise(done => setTimeout(done, 700));
    return json(res, 401, { error: 'Username atau password salah.' });
  }
  issue(res, user.id);
  return json(res, 200, { ok: true, user: { username: user.username } });
}
function logout(_req, res) {
  clearCookie(res, COOKIE);
  return json(res, 200, { ok: true });
}

module.exports = { cleanUsername, currentUser, issue, login, logout, passwordHash, passwordMatches, register, secret, USERNAME };
