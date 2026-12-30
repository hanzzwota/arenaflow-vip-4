function statCount(data, key) {
  const n = Number(data?.[key]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}
function initialKazumiStats(data, at = new Date().toISOString()) {
  const win = statCount(data, 'win'), lose = statCount(data, 'lose');
  return {
    baseline: { win, lose, match: win !== null && lose !== null ? win + lose : statCount(data, 'match'), last_win: win, last_lose: lose, at },
    session: { started_at: at, base_win: win, base_lose: lose, win: 0, lose: 0, streak_type: null, streak_count: 0, streak_known: true, last_results: [] },
    history: []
  };
}
function applyKazumiDelta(previous, data, at) {
  const oldWin = statCount(previous, 'win'), oldLose = statCount(previous, 'lose');
  const newWin = statCount(data, 'win'), newLose = statCount(data, 'lose');
  const session = { ...(previous?.session || {}) };
  const history = Array.isArray(previous?.history) ? previous.history.slice(-499) : [];
  if (oldWin === null || oldLose === null || newWin === null || newLose === null) {
    return { session: Object.keys(session).length ? session : initialKazumiStats(data, at).session, history };
  }
  const wins = Math.max(0, newWin - oldWin), losses = Math.max(0, newLose - oldLose);
  if (!session.started_at) Object.assign(session, initialKazumiStats(previous, at).session);
  if (wins || losses) {
    session.win = (Number(session.win) || 0) + wins;
    session.lose = (Number(session.lose) || 0) + losses;
    if (wins + losses === 1) {
      const result = wins ? 'W' : 'L';
      session.streak_count = session.streak_type === result ? (Number(session.streak_count) || 0) + 1 : 1;
      session.streak_type = result;
      session.streak_known = true;
      session.last_results = [...(Array.isArray(session.last_results) ? session.last_results : []), result].slice(-10);
    } else {
      // Aggregate totals cannot reveal the order of multiple matches between polls.
      session.streak_type = null;
      session.streak_count = 0;
      session.streak_known = false;
      session.last_results = [...(Array.isArray(session.last_results) ? session.last_results : []), ...Array(Math.min(10, wins + losses)).fill('?')].slice(-10);
    }
    history.push({ at, wins, losses, total_win: newWin, total_lose: newLose, session_win: session.win, session_lose: session.lose });
  }
  return { session, history: history.slice(-500) };
}
module.exports = { statCount, initialKazumiStats, applyKazumiDelta };
