// Aturan paket Gratis dan Premium, semuanya dicek di server.
const { db, fail } = require('./_db');
const { renderOverlay } = require('./_render');
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const THEMES = ['full', 'target'], ANIMS = ['banner', 'off'];

async function access(userId, count = false) {
  if (userId === ADMIN_ID) return { premium: true, used: 0, limit: 0, slots: 5 };
  const { data, error } = await db().rpc('overlay_access', { p_user: userId, p_count: count });
  if (error) { console.error('Paket:', error.code, error.message); throw fail('Status paket gagal dicek. Pastikan migrasi premium_limits sudah dijalankan.'); }
  return data;
}

// Gratis: pilihan Premium baru ditolak. Yang sudah tersimpan dibiarkan supaya tidak hilang.
function checkSave(values, old) {
  const deny = () => { throw fail('Fitur ini khusus Premium.', 403); };
  const s = values.state;
  if (s) {
    if (!THEMES.includes(s.d) && s.d !== old?.d) deny();
    for (const k of ['aw', 'al']) if (s.an[k] !== undefined && !ANIMS.includes(s.an[k]) && s.an[k] !== old?.an?.[k]) deny();
  }
  const a = values.anim;
  if (a) {
    if (a.t !== 'banner' || !['W', 'L'].includes(a.b)) deny();
    values.anim = { id: Number(a.id) || 0, b: a.b, t: 'banner', d: Math.min(2000, Math.max(300, Number(a.d) || 1800)) };
  }
  delete values.vip_html;
}

const notice = text => `<div id="ov" class="ov full" style="justify-content:center"><div class="tier">${text}</div></div>`;

// Isi overlay OBS. Akun gratis selalu dirender server, HTML kiriman browser tidak dipakai.
async function view(row, queue) {
  const full = () => (queue ? { html: row.vip_html } : { html: row.html || '', anim: row.anim || null });
  if (!row.user_id) return full();
  let a;
  try { a = await access(row.user_id, true); } catch { return full(); }
  if (a.premium) return full();
  if (a.used >= a.limit) return { html: notice('Batas gratis hari ini habis'), anim: null };
  if (queue) return { html: notice('Antrean khusus Premium') };
  let html = '';
  const s = row.state;
  if (s) try { html = renderOverlay({ ...s, d: THEMES.includes(s.d) ? s.d : 'full' }, row.kazumi_data).html; }
  catch (e) { console.error('Render gratis:', e.message); }
  const m = row.anim;
  return { html, anim: m?.b ? { id: m.id, b: m.b, d: m.d, t: 'banner' } : null };
}
module.exports = { access, checkSave, view, THEMES };
