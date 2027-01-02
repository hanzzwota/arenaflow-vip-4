 const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

let client;
function fail(message, status = 503) {
  return Object.assign(new Error(message), { status });
}

function db() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!url || !key) throw fail('Database belum dikonfigurasi. Isi SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY, lalu redeploy.');
  client ||= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}
function table() { return db().from('overlay_configs'); }
function userTable() { return db().from('user_accounts'); }
function mlbbTable() { return db().from('mlbb_accounts'); }

async function run(build) {
  const { data, error } = await build(table()).abortSignal(AbortSignal.timeout(8000));
  if (error) {
    console.error('Supabase:', error.code, error.message);
    throw fail('Database Supabase gagal diakses. Pengaturan belum tersimpan.');
  }
  return data;
}

async function runMlbb(build) {
  const { data, error } = await build(mlbbTable()).abortSignal(AbortSignal.timeout(8000));
  if (error) {
    console.error('Supabase mlbb_accounts:', error.code, error.message);
    if (error.code === '23505') throw fail('Akun tersebut sudah terdaftar atau sedang aktif.', 409);
    throw fail('Database multi-akun gagal diakses. Pastikan migrasi mlbb_accounts sudah dijalankan.');
  }
  return data;
}

async function runUsers(build) {
  const { data, error } = await build(userTable()).abortSignal(AbortSignal.timeout(8000));
  if (error) {
    if (error.code === '23505') throw fail('Username sudah terdaftar.', 409);
    console.error('Supabase user_accounts:', error.code, error.message);
    throw fail('Database akun gagal diakses. Pastikan migrasi user_accounts sudah dijalankan.');
  }
  return data;
}

const ownerKey = sid => crypto.createHash('sha256').update(sid).digest('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');

module.exports = { db, fail, newToken, ownerKey, run, runMlbb, runUsers };
