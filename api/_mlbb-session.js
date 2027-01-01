'use strict';

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function resetSessionStats(accountData = {}, at = new Date().toISOString()) {
  return {
    started_at: at,
    base_win: numeric(accountData.win) ?? 0,
    base_lose: numeric(accountData.lose) ?? 0,
    win: 0,
    lose: 0,
    manual_win: 0,
    manual_lose: 0,
    manual_results: [],
    used_w: 0,
    used_l: 0,
    streak_type: null,
    streak_count: 0,
    streak_known: true,
    last_results: []
  };
}

function applySessionDelta(previousSession, previousData, nextData) {
  const session = previousSession && typeof previousSession === 'object'
    ? { ...resetSessionStats(), ...previousSession }
    : resetSessionStats(previousData);
  const oldWin = numeric(previousData?.win), oldLose = numeric(previousData?.lose);
  const newWin = numeric(nextData?.win), newLose = numeric(nextData?.lose);
  if ([oldWin, oldLose, newWin, newLose].some(v => v === null) || newWin < oldWin || newLose < oldLose) return session;
  const wins = newWin - oldWin, losses = newLose - oldLose;
  session.win = (numeric(session.win) ?? 0) + wins;
  session.lose = (numeric(session.lose) ?? 0) + losses;
  // Match yang sudah dicatat manual lalu muncul di akun: jangan dihitung dua kali.
  for (const [result, count, manualKey, usedKey] of [['W', wins, 'manual_win', 'used_w'], ['L', losses, 'manual_lose', 'used_l']]) {
    const used = Math.min(count, numeric(session[manualKey]) ?? 0);
    if (!used) continue;
    session[manualKey] -= used;
    session[usedKey] = (numeric(session[usedKey]) ?? 0) + used;
    let drop = used;
    session.manual_results = (session.manual_results || []).filter(r => r !== result || drop-- <= 0);
  }
  if (wins + losses === 1) {
    const result = wins ? 'W' : 'L';
    session.streak_count = session.streak_type === result ? (numeric(session.streak_count) ?? 0) + 1 : 1;
    session.streak_type = result;
    session.streak_known = true;
    session.last_results = [...(Array.isArray(session.last_results) ? session.last_results : []), result].slice(-10);
  } else if (wins + losses > 1) {
    // Beberapa match sekaligus: jumlah W/L tepat. Urutan hanya pasti jika semuanya sejenis;
    // jika campuran dipakai urutan L lalu W (sama dengan applyKazumiMatches).
    const batch = [...Array(Math.min(10, losses)).fill('L'), ...Array(Math.min(10, wins)).fill('W')];
    const mixed = wins > 0 && losses > 0;
    const type = wins ? 'W' : 'L';
    session.streak_count = mixed ? 0 : (session.streak_type === type ? (numeric(session.streak_count) ?? 0) : 0) + wins + losses;
    session.streak_type = mixed ? null : type;
    session.streak_known = !mixed;
    session.last_results = [...(Array.isArray(session.last_results) ? session.last_results : []), ...batch].slice(-10);
  }
  return session;
}

// Hitungan manual dari browser; abaikan milik sesi lama atau yang sudah tercocokkan dengan akun.
function mergeManual(server, mine = {}) {
  if (mine.started_at !== server.started_at) return { ...server };
  const left = (key, used) => Math.max(0, Math.floor(Number(mine[key]) || 0) - ((Number(server[used]) || 0) - (Number(mine[used]) || 0)));
  const manual_win = left('manual_win', 'used_w'), manual_lose = left('manual_lose', 'used_l');
  const room = { W: manual_win, L: manual_lose };
  const manual_results = (Array.isArray(mine.manual_results) ? mine.manual_results : [])
    .slice().reverse().filter(r => room[r]-- > 0).reverse().slice(-10);
  return { ...server, manual_win, manual_lose, manual_results };
}

module.exports = { resetSessionStats, applySessionDelta, mergeManual };
