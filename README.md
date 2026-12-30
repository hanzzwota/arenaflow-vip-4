# ARENAFLOW

Counter manual, sinkronisasi akun Mobile Legends, dan overlay OBS. Domain aplikasi: [arenaflow-phi.vercel.app](https://arenaflow-phi.vercel.app).

## Deploy di Vercel

Hubungkan repo ini ke Vercel dan deploy dari branch `main`. Fungsi API berada di `api/`; OTP dan login memakai Rone Arena API melalui fungsi serverless same-origin. Token login disimpan dalam cookie `HttpOnly`, bukan di JavaScript browser atau memori global fungsi.

Penyimpanan overlay memakai Supabase:

1. Di Supabase, buka **SQL Editor** lalu jalankan `supabase/migrations/20261230000000_overlay_configs.sql`.
2. Di **Vercel → Settings → Environment Variables**, isi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` (rahasia, jangan diberi awalan publik).
3. Redeploy.

Setelah deploy:

- Buka [aplikasi ARENAFLOW](https://arenaflow-phi.vercel.app), masuk ke **Akun MLBB**, isi Game ID dan Zone ID, lalu tekan **Kirim kode ke mail in-game**. Kode tidak dikirim selama tes deployment; permintaan OTP baru terjadi saat tombol itu ditekan.
- Buka **Overlay** dan salin URL Browser Source ke OBS. Untuk OBS, gunakan link utama; link antrean VIP tersedia di bagian antrean.
- Jika API mengembalikan 404 pada deployment, pastikan root proyek Vercel menunjuk ke root repo dan deploy terbaru sudah selesai.

## Pengembangan lokal

Butuh Node.js 22. Buat `.env` berisi dua variabel di atas, jalankan `npm install`, lalu `node --env-file=.env server.js`.

## Catatan

- Data akun bersumber dari [Rone Arena API](https://arena.rone.dev), layanan pihak ketiga yang tidak resmi.
- Emblem rank adalah aset milik pemilik game; game data © Moonton.
- Pemilik overlay dikenali lewat cookie sesi. Jika cookie dihapus, data lama tidak bisa diambil kembali dari browser.
