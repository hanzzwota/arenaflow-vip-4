const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

let client;
function fail(message, status = 503) {
  return Object.assign(new Error(message), { status });
}

function table() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!url || !key) throw fail('Database belum dikonfigurasi. Isi SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY, lalu redeploy.');
  client ||= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client.from('overlay_configs');
}

async function run(build) {
  const { data, error } = await build(table()).abortSignal(AbortSignal.timeout(8000));
  if (error) {
    console.error('Supabase:', error.code, error.message);
    throw fail('Database Supabase gagal diakses. Pengaturan belum tersimpan.');
  }
  return data;
}

const ownerKey = sid => crypto.createHash('sha256').update(sid).digest('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');

module.exports = { fail, newToken, ownerKey, run };
