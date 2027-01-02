'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/local/[action].js');
const { gmail } = require('../api/_email');

const call = async (action, method = 'GET') => {
  let body;
  const res = { statusCode: 200, setHeader() {}, getHeader() {}, end: s => { body = JSON.parse(s); } };
  await handler({ method, headers: {}, query: { action }, url: '/api/local/' + action, body: {} }, res);
  return { status: res.statusCode, body };
};

test('semua modul yang dipanggil server ada dan menolak tamu', async () => {
  for (const [action, method] of [['profile'], ['trial'], ['trial-claim', 'POST'], ['admin-summary'], ['admin-users'], ['plan']]) {
    assert.equal((await call(action, method)).status, 401, action);
  }
});
test('db diekspor untuk panel dan cek Premium', () => assert.equal(typeof require('../api/_db').db, 'function'));
test('variasi Gmail dianggap satu alamat', () => {
  assert.equal(gmail('A.b+trial@googlemail.com'), 'ab@gmail.com');
  assert.throws(() => gmail('a@yahoo.com'));
});
