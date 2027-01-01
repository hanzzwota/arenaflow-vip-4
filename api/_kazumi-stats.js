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
// AF V1 sering memperbarui bintang lebih dulu daripada total win/lose.
// raw_* = angka asli provider, pend_* = match dari bintang yang belum muncul di total provider.
function reconcileKazumi(previous, data, level) {
  const oldWin = statCount(previous, 'win'), oldLose = statCount(previous, 'lose');
  const win = statCount(data, 'win'), lose = statCount(data, 'lose');
  if ([oldWin, oldLose, win, lose].includes(null)) return data;
  const baseWin = statCount(previous, 'raw_win') ?? oldWin, baseLose = statCount(previous, 'raw_lose') ?? oldLose;
  const rawWin = Math.max(win, baseWin), rawLose = Math.max(lose, baseLose);
  let pendW = statCount(previous, 'pend_w') || 0, pendL = statCount(previous, 'pend_l') || 0;
  let addW = rawWin - baseWin, addL = rawLose - baseLose;
  const counted = addW + addL > 0;
  const usedW = Math.min(addW, pendW), usedL = Math.min(addL, pendL);
  addW -= usedW; addL -= usedL; pendW -= usedW; pendL -= usedL;
  const hasStars = d => d && (d.stars !== undefined || d.points !== undefined);
  if (!counted && hasStars(previous) && hasStars(data)) {
    const diff = level(data) - level(previous);
    // Selisih besar dianggap reset season atau koreksi, bukan satu match.
    if (diff > 0 && diff <= 3) { addW = 1; pendW += 1; }
    else if (diff === -1) { addL = 1; pendL += 1; }
  }
  return { ...data, win: oldWin + addW, lose: oldLose + addL, raw_win: rawWin, raw_lose: rawLose, pend_w: pendW, pend_l: pendL };
}
module.exports = { reconcileKazumi, statCount, initialKazumiStats, applyKazumiDelta };
