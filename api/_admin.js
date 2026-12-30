const crypto = require('node:crypto');
const { cookies, json, setCookie, clearCookie } = require('./_lib');
const { run, runUsers } = require('./_db');
const providers = require('./_providers');
const accounts = require('./_accounts');

const COOKIE = 'af_admin';
const TTL = 60 * 60 * 12;
const FEATURES = { akun: ['account', 'send-vc', 'login', 'kazumi-account', 'kazumi-status', 'kazumi-refresh', 'kazumi-disconnect', 'kazumi-history', 'kazumi-reset-session'], overlay: ['overlay', 'new-link'], vip: [] };

const hmac = text => crypto.createHmac('sha256', `${process.env.ADMIN_PASSWORD}|${process.env.SUPABASE_SERVICE_ROLE_KEY}`).update(text).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(hmac(String(a)), 'hex'), Buffer.from(hmac(String(b)), 'hex'));
const configured = () => !!(process.env.ADMIN_USER && process.env.ADMIN_PASSWORD);

function isAdmin(req) {
  const [exp, sig] = String(cookies(req)[COOKIE] || '').split('.');
  return configured() && Number(exp) > Date.now() && !!sig && same(sig, hmac(exp));
}

async function flags() {
  try {
    const rows = await run(t => t.select('state').eq('owner_key', '__settings__'));
    return rows[0]?.state || {};
  } catch { return {}; }
}

// true = permintaan sudah dijawab di sini
async function guard(req, res, action) {
  const body = req.body || {};
  if (action === 'session') {
    const admin = isAdmin(req);
    const user = accounts.currentUser(req);
    let vip = admin;
    if (user) {
      try {
        const row = await runUsers(t => t.select('is_vip').eq('id', user.id).maybeSingle());
        vip = !!row?.is_vip;
      } catch { vip = false; }
    }
    json(res, 200, { admin, user: !!user, vip, authenticated: admin || !!user, off: admin ? await flags() : {} });
  } else if (action === 'user-register' && req.method === 'POST') {
    await accounts.register(req, res, body);
  } else if (action === 'user-login' && req.method === 'POST') {
    await accounts.login(req, res, body);
  } else if (action === 'user-logout' && req.method === 'POST') {
    accounts.logout(req, res);
  } else if (action === 'app-login' && req.method === 'POST') {
    if (configured() && (same(body.username, process.env.ADMIN_USER) & same(body.password, process.env.ADMIN_PASSWORD))) {
      clearCookie(res, 'af_user');
      const exp = String(Date.now() + TTL * 1000);
      setCookie(res, COOKIE, `${exp}.${hmac(exp)}`, TTL);
      json(res, 200, { ok: true, role: 'admin' });
    } else {
      clearCookie(res, COOKIE);
      clearCookie(res, 'af_user');
      await accounts.login(req, res, { username: body.username, password: body.password });
    }
  } else if (action === 'app-logout' && req.method === 'POST') {
    clearCookie(res, COOKIE);
    accounts.logout(req, res);
  } else if (action === 'admin-login' && req.method === 'POST') {
    if (!configured()) json(res, 503, { error: 'ADMIN_USER dan ADMIN_PASSWORD belum diisi di Vercel.' });
    else if (same(body.user, process.env.ADMIN_USER) & same(body.password, process.env.ADMIN_PASSWORD)) {
      const exp = String(Date.now() + TTL * 1000);
      setCookie(res, COOKIE, `${exp}.${hmac(exp)}`, TTL);
      json(res, 200, { ok: true });
    } else {
      await new Promise(done => setTimeout(done, 1500)); // perlambat tebak-tebakan
      json(res, 401, { error: 'Username atau password salah.' });
    }
  } else if (action === 'admin-logout' && req.method === 'POST') {
    if (!isAdmin(req)) json(res, 401, { error: 'Silakan login sebagai admin dulu.' });
    else { clearCookie(res, COOKIE); json(res, 200, { ok: true }); }
  } else if (['maintenance', 'api-status', 'api-settings', 'api-reset', 'vip-set'].includes(action)) {
    if (!isAdmin(req)) json(res, 401, { error: 'Silakan login sebagai admin dulu.' });
    else if (action === 'maintenance' && req.method === 'POST') {
      const rows = await run(t => t.select('state').eq('owner_key', '__settings__'));
      const state = { ...(rows[0]?.state || {}), ...Object.fromEntries(Object.keys(FEATURES).map(k => [k, body[k] === true])) };
      await run(t => t.upsert({ owner_key: '__settings__', is_active: false, state }, { onConflict: 'owner_key' }));
      json(res, 200, { ok: true });
    } else if (action === 'api-status' && req.method === 'GET') {
      const cfg = await providers.readConfig();
      json(res, 200, providers.publicConfig(cfg));
    } else if (action === 'api-settings' && req.method === 'POST') {
      const cfg = await providers.updateConfig(body);
      json(res, 200, { ok: true, ...cfg });
    } else if (action === 'api-reset' && req.method === 'POST') {
      json(res, 200, { ok: true, ...(await providers.resetConfig()) });
    } else if (action === 'vip-set' && req.method === 'POST') {
      const username = String(body.username || '').trim().toLowerCase();
      if (!/^[a-z0-9_]{3,24}$/.test(username) || typeof body.is_vip !== 'boolean') {
        json(res, 400, { error: 'Username atau status VIP tidak valid.' });
      } else {
        const updated = await runUsers(t => t.update({ is_vip: body.is_vip }).eq('username', username).select('username,is_vip').maybeSingle());
        if (!updated) json(res, 404, { error: 'Username tidak ditemukan.' });
        else json(res, 200, { ok: true, user: updated });
      }
    } else return false;
  } else {
    const feature = Object.keys(FEATURES).find(k => FEATURES[k].includes(action));
    if (!feature || !(await flags())[feature] || isAdmin(req)) return false;
    json(res, 503, { error: 'Fitur ini sedang maintenance.' });
  }
  return true;
}

module.exports = { guard };
