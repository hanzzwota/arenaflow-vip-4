const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./_db');
const { fetchKazumi, readConfig, report } = require('./_providers');
const { statCount, initialKazumiStats, applyKazumiDelta } = require('./_kazumi-stats');
const { json } = require('./_lib');

let templateParts;
function readTemplate() {
  if (templateParts) return templateParts;
  const source = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  const css = source.match(/<style>[\s\S]*?<\/style>/);
  const fx = source.match(/<script id="fx">[\s\S]*?<\/script>/);
  if (!css || !fx) throw new Error('Template overlay ARENAFLOW tidak ditemukan.');
  templateParts = { css: css[0], fx: fx[0] };
  return templateParts;
}

function sendHtml(res, html) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Blokir script/handler yang menyusup lewat HTML tersimpan
  const nonce = crypto.randomBytes(16).toString('base64');
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; connect-src 'self'`);
  res.end(html.replace(/<script(?=[ >])/g, `<script nonce="${nonce}"`));
}

function overlayPage(state = {}) {
  const { css, fx } = readTemplate();
  const outerBackground = state.state?.u?.transparent === false ? '#080808' : 'transparent';
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=Inter:wght@400;600&display=swap" rel="stylesheet">${css}<style>html,body{background:${outerBackground}!important;margin:0;padding:0}#box{container-type:inline-size;padding:12px}#overlay-content:empty{display:none}.af-kazumi{margin-top:8px;padding:10px 14px;border:1px solid #ffffff24;border-radius:12px;background:linear-gradient(120deg,#14131ddd,#201831dd);color:#fff;font:600 12px Inter,sans-serif;box-shadow:0 8px 24px #0008;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.af-kazumi[hidden]{display:none}.af-kazumi strong{font:700 15px 'Chakra Petch',sans-serif}.af-kazumi small{display:block;color:#c8c4d4;margin-top:3px}.af-kazumi .af-rank{color:#d9c5ff}.af-kazumi .af-stats{margin-left:auto;color:#ddd}</style></head><body><div id="box"><div id="overlay-content"></div><aside id="account-info" class="af-kazumi" hidden></aside></div>${fx}<script>
let html = '', seen = null;
let accountSignature = '';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function updateOverlayStats(account, session) {
  const root = document.querySelector('#overlay-content .ov');
  if (!root || !account) return;
  const win = Number(account.win) || 0, lose = Number(account.lose) || 0;
  const match = Number(account.match) || win + lose;
  const wr = match ? (win / match * 100).toFixed(2) + '%' : '0%';
  const w = root.querySelector('.w'), l = root.querySelector('.l');
  if (w) w.textContent = 'WIN ' + win;
  if (l) l.textContent = 'LOSE ' + lose;
  for (const node of root.querySelectorAll('span')) {
    if (/%$/.test((node.textContent || '').trim())) node.textContent = wr;
  }
  const nums = root.querySelectorAll('.row .n');
  if (nums.length > 1) nums[1].textContent = String(match);
  const recent = Array.isArray(session?.last_results) ? session.last_results.slice(-10) : [];
  const signature = recent.join(','), changed = root._afResults !== undefined && root._afResults !== signature;
  root._afResults = signature;
  const historyRow = root.querySelector('.h');
  if (historyRow) historyRow.innerHTML = recent.map((value, i) => '<i class="' + (value === '?' ? 'unknown' : value) + (changed && i === recent.length - 1 ? ' new' : '') + '">' + (value || '') + '</i>').join('');
  const streak = root.querySelector('.sk b');
  const type = session?.streak_type, count = Number(session?.streak_count) || 0;
  if (streak) streak.textContent = session?.streak_known === false ? '?' : type === 'W' ? count : 0;
  root.classList.toggle('hot', session?.streak_known !== false && type === 'W' && count >= 3);
  root.classList.toggle('sad', session?.streak_known !== false && type === 'L' && count >= 3);
  const counterValue = root.querySelector('.target-star-value');
  if (counterValue) {
    const stars = Number(account.stars ?? account.points);
    if (Number.isFinite(stars)) counterValue.textContent = String(stars);
  }
}
function showAccount(account, syncedAt, session) {
  const node = document.getElementById('account-info');
  if (!account || typeof account !== 'object') { node.hidden = true; node.innerHTML = ''; return; }
  const rank = [account.rank, account.division].filter(Boolean).join(' ');
  const points = account.stars ?? account.points;
  const stats = [];
  if (points !== undefined) stats.push('★ ' + esc(points));
  if (account.win !== undefined) stats.push('WIN ' + esc(account.win));
  if (account.lose !== undefined) stats.push('LOSE ' + esc(account.lose));
  if (account.wr !== undefined) stats.push('WR ' + esc(account.wr) + '%');
  if (session && session.streak_known !== false && session.streak_type) stats.push((session.streak_type === 'W' ? 'WIN STREAK ' : 'LOSE STREAK ') + esc(session.streak_count || 0));
  const updated = syncedAt ? new Date(syncedAt).toLocaleTimeString('id-ID') : '';
  node.innerHTML = '<div><strong>' + esc(account.name || 'Akun MLBB') + '</strong><small>Game ID ' + esc(account.game_id || '-') + ' · Zone ID ' + esc(account.zone_id || '-') + '</small></div><div class="af-rank">' + esc(rank || 'Rank tersedia') + '</div>' + (stats.length ? '<div class="af-stats">' + stats.join(' · ') + '</div>' : '') + (updated ? '<small>Data disimpan ' + esc(updated) + '</small>' : '');
  node.hidden = false;
}
function milestoneFx(root, kind, duration = 4200) {
  root.querySelectorAll('.bn').forEach(node => node.remove());
  const e = document.createElement('div');
  const title = kind === 'honor' ? 'MYTHICAL HONOR UNLOCKED' : kind === 'glory' ? 'MYTHICAL GLORY ACHIEVED' : 'MYTHICAL IMMORTAL UNLOCKED';
  e.className = 'bn fxl rankfx ' + kind;
  e.innerHTML = '<div class="rank-card"><img src="' + (root.querySelector('img')?.src || '') + '" alt=""><span>' + esc(root.querySelector('.tier')?.textContent || '') + '</span></div><div class="rank-arrow">★</div><strong>' + title + '</strong>';
  for (let i = 0; i < (kind === 'immortal' ? 42 : kind === 'glory' ? 32 : 24); i++) {
    const p = document.createElement('i'); p.className = 'particle'; p.style.left = (5 + Math.random() * 90) + '%'; p.style.top = (8 + Math.random() * 80) + '%'; e.append(p);
    p.animate([{ transform: 'scale(.2)', opacity: 0 }, { transform: 'scale(1.8)', opacity: 1, offset: .35 }, { transform: 'translateY(-10cqw) scale(.1)', opacity: 0 }], { duration: duration * .8 + Math.random() * duration * .5, delay: Math.random() * duration * .25, fill: 'both' });
  }
  root.append(e);
  e.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'scale(1.04)', offset: .2 }, { opacity: 1, transform: 'scale(1)', offset: .82 }, { opacity: 0, transform: 'scale(1.08)' }], { duration, fill: 'both' }).onfinish = () => e.remove();
}
async function tick() {
  try {
    const r = await fetch(location.pathname + '/data', { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      if (j.html !== html) {
        const box = document.getElementById('overlay-content');
        html = j.html || '';
        location.pathname.endsWith('/vip') ? vipSwap(box, html) : box.innerHTML = html;
      }
      const signature = JSON.stringify([j.account || null, j.session || null, j.kazumi_synced_at || null]);
      if (signature !== accountSignature) { accountSignature = signature; showAccount(j.account, j.kazumi_synced_at, j.session); }
      updateOverlayStats(j.account, j.session);
      const id = j.anim ? j.anim.id : 0, o = document.getElementById('ov');
      if (seen !== null && id && id !== seen && o) ['honor', 'glory', 'immortal'].includes(j.anim.t) ? milestoneFx(o, j.anim.t, j.anim.d || 4200) : j.anim.b ? banner(o, j.anim.b, j.anim.d, j.anim.t) : o.animate(j.anim.f, { duration: j.anim.d, easing: 'ease-in-out' });
      seen = id;
    }
  } catch {}
  setTimeout(tick, 900);
}
tick();
</script></body></html>`;
}

async function refreshOverlayKazumi(token, state) {
  if (!state?.kazumi_game_id || !state?.kazumi_server_id || !state?.kazumi_data) return false;
  try {
    const now = Date.now();
    const lastSuccess = Date.parse(state.kazumi_synced_at || '');
    const lastAttempt = Date.parse(state.kazumi_last_attempt_at || '');
    if (Number.isFinite(lastSuccess) && now - lastSuccess < 55000) return false;
    if (Number.isFinite(lastAttempt) && now - lastAttempt < 15000) return false;
    const cfg = await readConfig();
    const active = cfg.mode === 'manual' ? cfg.selected : cfg.active;
    if (active !== 'kazumi') return false;
    const attemptedAt = new Date(now).toISOString();
    const claimed = await run(t => {
      let q = t.update({ kazumi_last_attempt_at: attemptedAt }).eq('overlay_id', token);
      q = state.kazumi_last_attempt_at ? q.eq('kazumi_last_attempt_at', state.kazumi_last_attempt_at) : q.is('kazumi_last_attempt_at', null);
      return q.select('id');
    });
    if (!claimed.length) return false;
    try {
      const data = await fetchKazumi(state.kazumi_game_id, state.kazumi_server_id);
      const syncedAt = new Date().toISOString();
      const delta = applyKazumiDelta({
        win: state.kazumi_data.win, lose: state.kazumi_data.lose,
        session: state.kazumi_session, history: state.kazumi_history
      }, data, syncedAt);
      const oldBaseline = state.kazumi_baseline && Object.keys(state.kazumi_baseline).length
        ? state.kazumi_baseline : initialKazumiStats(state.kazumi_data, syncedAt).baseline;
      const baseline = {
        ...oldBaseline, last_win: statCount(data, 'win'), last_lose: statCount(data, 'lose'),
        role_id: state.kazumi_game_id, zone_id: state.kazumi_server_id
      };
      await run(t => t.update({
        kazumi_data: { ...data, game_id: state.kazumi_game_id, zone_id: state.kazumi_server_id },
        kazumi_baseline: baseline, kazumi_session: delta.session, kazumi_history: delta.history,
        kazumi_synced_at: syncedAt, kazumi_last_error: null
      }).eq('overlay_id', token).eq('kazumi_last_attempt_at', attemptedAt).select('id'));
      try { await report('kazumi', true, null, { scope: 'personal' }); } catch {}
      return true;
    } catch (error) {
      const message = String(error?.message || 'Kazumi gagal mengambil data.').slice(0, 220);
      await run(t => t.update({ kazumi_last_error: message }).eq('overlay_id', token).eq('kazumi_last_attempt_at', attemptedAt));
      try { await report('kazumi', false, error, { scope: 'personal' }); } catch {}
      return false;
    }
  } catch (error) {
    console.error('Overlay Kazumi refresh:', error.message);
    return false;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const url = new URL(req.url, 'http://x');
  // Dari rewrite Vercel path ada di ?p=, di server lokal ada di pathname
  const rest = url.searchParams.getAll('p').join('/') || url.pathname.replace(/^\/api\/overlay\/?/, '');
  const parts = rest.split('/').filter(Boolean);
  const [token, mode] = parts;
  if (!/^[a-f0-9]{48}$/.test(token || '') || parts.length > 3) return json(res, 404, { error: 'Link overlay tidak valid.' });
  try {
    if (req.method !== 'GET') return json(res, 405, { error: 'Metode tidak didukung.' });
    let [state] = await run(t => t.select('html,vip_html,anim,state,kazumi_data,kazumi_synced_at,kazumi_session,kazumi_baseline,kazumi_history,kazumi_game_id,kazumi_server_id,kazumi_last_attempt_at').eq('overlay_id', token).eq('is_active', true));
    if (!state) return json(res, 404, { error: 'Link overlay tidak ditemukan atau sudah diganti.' });
    if (!mode) return sendHtml(res, overlayPage(state));
    if (mode === 'data' || (mode === 'vip' && parts[2] === 'data')) {
      const refreshed = await refreshOverlayKazumi(token, state);
      if (refreshed) {
        [state] = await run(t => t.select('html,vip_html,anim,kazumi_data,kazumi_synced_at,kazumi_session').eq('overlay_id', token).eq('is_active', true));
        if (!state) return json(res, 404, { error: 'Link overlay tidak ditemukan atau sudah diganti.' });
      }
      if (mode === 'data') return json(res, 200, { html: state.html || '', anim: state.anim || null, account: state.kazumi_data || null, session: state.kazumi_session || null, kazumi_synced_at: state.kazumi_synced_at || null });
      return json(res, 200, { html: state.vip_html, account: state.kazumi_data || null, session: state.kazumi_session || null, kazumi_synced_at: state.kazumi_synced_at || null });
    }
    if (mode === 'vip') return sendHtml(res, overlayPage(state));
    return json(res, 404, { error: 'Rute overlay tidak ditemukan.' });
  } catch (error) {
    return json(res, Number(error.status) || 503, { error: error.message || 'Overlay sementara tidak dapat dimuat.' });
  }
};
