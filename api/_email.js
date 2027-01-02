// Daftar dan verifikasi Gmail dengan kode 6 digit.
const crypto = require('node:crypto');
const { json } = require('./_lib');
const { db, fail } = require('./_db');
const q = require('./_q');
const a = require('./_accounts');

// titik dan +label di Gmail menuju kotak masuk yang sama
function gmail(value) {
  const m = String(value || '').trim().toLowerCase().match(/^([a-z0-9.+]{1,64})@(gmail|googlemail)\.com$/);
  const name = m && m[1].split('+')[0].replace(/\./g, '');
  if (!name) throw fail('Isi alamat Gmail yang benar.', 400);
  return name + '@gmail.com';
}
const hash = (...parts) => crypto.createHmac('sha256', a.secret()).update(parts.join('|')).digest('hex');

let mailer;
async function send(to, code) {
  const { GMAIL_USER: user, GMAIL_APP_PASSWORD: pass } = process.env;
  if (!user || !pass) throw fail('Pengiriman email belum diatur (GMAIL_USER dan GMAIL_APP_PASSWORD).');
  mailer ||= require('nodemailer').createTransport({ service: 'gmail', auth: { user, pass }, connectionTimeout: 8000, socketTimeout: 8000 });
  await mailer.sendMail({ from: `ArenaFlow <${user}>`, to, subject: 'Kode verifikasi ArenaFlow', text: `Kode kamu: ${code}\nBerlaku 10 menit. Abaikan kalau kamu tidak memintanya.` });
}
async function sendCode(email, purpose) {
  const code = String(crypto.randomInt(1000000)).padStart(6, '0');
  if (!(await q(db().rpc('af_put_code', { p_email: email, p_purpose: purpose, p_hash: hash(email, purpose, code) })))) throw fail('Tunggu 1 menit sebelum minta kode lagi.', 429);
  try { await send(email, code); }
  catch (error) {
    await q(db().from('af_codes').delete().eq('email', email).eq('purpose', purpose));
    if (error.status) throw error;
    console.error('Email:', error.message);
    throw fail('Kode gagal dikirim. Coba lagi.', 502);
  }
}
async function useCode(email, purpose, code) {
  if (!(await q(db().rpc('af_use_code', { p_email: email, p_purpose: purpose, p_hash: hash(email, purpose, String(code)) })))) throw fail('Kode salah atau kedaluwarsa.', 400);
}
const taken = async (column, value) => (await q(db().from('user_accounts').select('id').eq(column, value).limit(1))).length > 0;

async function handle(req, res, action, method) {
  if (method !== 'POST' || !['register-code', 'register-verify', 'email-code', 'email-verify'].includes(action)) return false;
  const b = req.body || {}, email = gmail(b.email);
  if (action.startsWith('register')) {
    const username = a.cleanUsername(b.username), password = String(b.password || '');
    if (!a.USERNAME.test(username)) throw fail('Username harus 3–24 karakter: huruf, angka, atau garis bawah.', 400);
    if (password.length < 8 || password.length > 128) throw fail('Password harus 8–128 karakter.', 400);
    if (await taken('username', username)) throw fail('Username sudah dipakai.', 409);
    if (await taken('google_email', email)) throw fail('Gmail sudah dipakai akun lain.', 409);
    const purpose = 'daftar:' + username;
    if (action === 'register-code') await sendCode(email, purpose);
    else {
      await useCode(email, purpose, b.code);
      const user = await q(db().from('user_accounts').insert({ username, password_hash: await a.passwordHash(password), google_email: email }).select('id').single());
      a.issue(res, user.id);
    }
  } else {
    const me = a.currentUser(req);
    if (!me) return json(res, 401, { error: 'Masuk dulu.' }), true;
    if (await taken('google_email', email)) throw fail('Gmail sudah dipakai akun lain.', 409);
    const purpose = 'taut:' + me.id;
    if (action === 'email-code') await sendCode(email, purpose);
    else {
      await useCode(email, purpose, b.code);
      await q(db().from('user_accounts').update({ google_email: email }).eq('id', me.id).is('google_email', null));
    }
  }
  return json(res, 200, { ok: true }), true;
}
module.exports = { handle, gmail };
