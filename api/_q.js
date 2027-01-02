// Jalankan query Supabase; pesan error database tidak diteruskan ke browser.
const { fail } = require('./_db');
module.exports = async query => {
  const { data, error } = await query;
  if (!error) return data;
  console.error('Supabase:', error.code, error.message);
  if (error.code === '23505') throw fail('Username atau Gmail sudah dipakai.', 409);
  throw fail('Database gagal diakses. Pastikan semua migrasi sudah dijalankan.');
};
