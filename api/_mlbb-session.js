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

module.exports = { resetSessionStats, applySessionDelta };
