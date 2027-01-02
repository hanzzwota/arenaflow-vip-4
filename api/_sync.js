// Jeda pengecekan akun MLBB (detik), diatur admin. Disimpan di baris __settings__.
const { run } = require('./_db');
const clamp = v => Math.min(300, Math.max(5, Math.round(Number(v)) || 15));
let cache = { at: 0, sec: 15 };

const settings = async () => (await run(t => t.select('state').eq('owner_key', '__settings__')))[0]?.state || {};

async function getSyncSeconds(fresh = false) {
  if (!fresh && Date.now() - cache.at < 30000) return cache.sec;
  try { cache = { at: Date.now(), sec: clamp((await settings()).sync_seconds) }; }
  catch (e) { console.error('Sync settings:', e.message); }
  return cache.sec;
}

async function setSyncSeconds(value) {
  const sec = clamp(value);
  const state = { ...(await settings()), sync_seconds: sec };
  await run(t => t.upsert({ owner_key: '__settings__', is_active: false, state }, { onConflict: 'owner_key' }));
  cache = { at: Date.now(), sec };
  return sec;
}

module.exports = { getSyncSeconds, setSyncSeconds };
