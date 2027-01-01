'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resetSessionStats, applySessionDelta, mergeManual } = require('../api/_mlbb-session');
const { renderOverlay } = require('../api/_render');

test('session counters are isolated when a different account is reset', () => {
  const accountA = applySessionDelta(resetSessionStats({ win: 100, lose: 80 }), { win: 100, lose: 80 }, { win: 101, lose: 80 });
  accountA.manual_win = 2;
  const accountB = resetSessionStats({ win: 500, lose: 200 });
  assert.deepEqual([accountA.win, accountA.lose, accountA.manual_win], [1, 0, 2]);
  assert.deepEqual([accountB.win, accountB.lose, accountB.manual_win], [0, 0, 0]);
});

test('automatic W/L deltas and uncertain multi-match streaks are tracked', () => {
  let session = resetSessionStats({ win: 10, lose: 5 });
  session = applySessionDelta(session, { win: 10, lose: 5 }, { win: 11, lose: 5 });
  assert.deepEqual([session.win, session.lose, session.streak_type, session.streak_count], [1, 0, 'W', 1]);
  session = applySessionDelta(session, { win: 11, lose: 5 }, { win: 13, lose: 6 });
  assert.deepEqual([session.win, session.lose, session.streak_known], [3, 1, false]);
});

test('overlay uses the active account session counters rather than another account legacy array', () => {
  const state = { rid: 136, t: 'mythic', s: 0, m: ['W', 'L'], d: 'full', ids: [], u: { auto: 1, c: '#8b5cf6', e: 25, r: 2.5, m: 1, h: 1, s: 1 }, an: { aw: 'banner', al: 'banner', ad: 1800, ak: 2, v: 2 }, name: 'Tester', g: [], q: [], f: [], showGoals: true, sessionStats: { win: 4, lose: 2, manual_win: 1, manual_lose: 0, streak_type: 'W', streak_count: 3, streak_known: true, last_results: ['L', 'W', 'W', 'W'] } };
  const output = renderOverlay(state, { name: 'Tester', rank: 'Mythic', stars: 5 }, []);
  assert.match(output.html, /WIN 5/);
  assert.match(output.html, /LOSE 2/);
});

test('a late batch of matches is shown as W/L, never as question marks', () => {
  let session = resetSessionStats({ win: 100, lose: 80 });
  session = applySessionDelta(session, { win: 100, lose: 80 }, { win: 100, lose: 81 });
  session = applySessionDelta(session, { win: 100, lose: 81 }, { win: 104, lose: 81 });
  assert.deepEqual(session.last_results, ['L', 'W', 'W', 'W', 'W']);
  assert.deepEqual([session.streak_type, session.streak_count, session.streak_known], ['W', 4, true]);
});

test('a manual win is not counted twice once the account reports it', () => {
  const start = resetSessionStats({ win: 10, lose: 5 });
  const clicked = { ...start, manual_win: 1, manual_results: ['W'] };
  const synced = applySessionDelta(clicked, { win: 10, lose: 5 }, { win: 11, lose: 5 });
  assert.deepEqual([synced.win, synced.manual_win, synced.manual_results, synced.used_w], [1, 0, [], 1]);
  // Browser yang belum tahu tidak boleh menghidupkan lagi hitungan manual.
  assert.equal(mergeManual(synced, clicked).manual_win, 0);
  assert.equal(mergeManual(resetSessionStats({}, 'baru'), clicked).manual_win, 0);
});

test('overlay stars follow the connected account', () => {
  const base = { rid: 140, prid: 141, t: 'mythic', s: 4, m: [], d: 'full', an: {}, g: [], q: [] };
  const account = { rank: 'Mythic', stars: 5 };
  const a = renderOverlay(base, account).state, b = renderOverlay({ ...base, rid: 150, prid: a.prid }, account).state;
  assert.equal(b.rid, a.rid);
});
