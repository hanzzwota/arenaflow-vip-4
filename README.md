# ARENAFLOW

Counter manual, sinkronisasi akun Mobile Legends, dan overlay OBS. Domain aplikasi: [arenaflow-phi.vercel.app](https://arenaflow-phi.vercel.app).

## Deploy di Vercel

Hubungkan repo ini ke Vercel dan deploy dari branch `main`. Fungsi API berada di `api/`; OTP dan login memakai Rone Arena API melalui fungsi serverless same-origin. Token login disimpan dalam cookie `HttpOnly`, bukan di JavaScript browser atau memori global fungsi.

Penyimpanan overlay memakai Supabase:

1. Di Supabase, buka **SQL Editor** lalu jalankan berurutan `supabase/migrations/20261230000000_overlay_configs.sql`, `supabase/migrations/20261230010000_user_accounts.sql`, dan `supabase/migrations/20261230020000_kazumi_account_sync.sql`, lalu `supabase/migrations/20261230030000_kazumi_statistics_history.sql`.
2. Di **Vercel → Settings → Environment Variables**, isi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` (rahasia, jangan diberi awalan publik).
3. Redeploy.

Setelah deploy:

- Buka [aplikasi ARENAFLOW](https://arenaflow-phi.vercel.app), masuk ke **Akun MLBB**. Provider mengikuti konfigurasi aktif Admin; jika Kazumi aktif, isi Game ID dan Zone ID lalu tekan **Hubungkan Akun**.
- Buka **Overlay** dan salin URL Browser Source ke OBS. Untuk OBS, gunakan link utama; link antrean VIP tersedia di bagian antrean.
- Jika API mengembalikan 404 pada deployment, pastikan root proyek Vercel menunjuk ke root repo dan deploy terbaru sudah selesai.

## Pengembangan lokal

Butuh Node.js 22. Buat `.env` berisi dua variabel di atas, jalankan `npm install`, lalu `node --env-file=.env server.js`.

## Catatan

- Data akun bersumber dari [Rone Arena API](https://arena.rone.dev), layanan pihak ketiga yang tidak resmi.
- Emblem rank adalah aset milik pemilik game; game data © Moonton.
- Pengaturan dan akun tersimpan per user ID Supabase; overlay menggunakan token unik sebagai URL Browser Source.

## Login dan pendaftaran

Halaman depan meminta login sebelum dashboard dibuka. Pengguna baru dapat memilih **Daftar** dengan username 3–24 karakter (huruf, angka, garis bawah) dan password 8–128 karakter. Password akun pengguna disimpan sebagai hash scrypt di tabel `user_accounts`; akun pengguna tidak memperoleh akses ke panel admin. Data aplikasi pengguna terikat ke ID akunnya, sehingga tetap tersedia saat login kembali. Pastikan migrasi `supabase/migrations/20261230010000_user_accounts.sql` sudah dijalankan di Supabase sebelum pendaftaran digunakan.

Gunakan satu formulir **Masuk** untuk semua akun. Server mencocokkan kredensial terhadap `ADMIN_USER` dan `ADMIN_PASSWORD`; jika cocok, sesi admin dibuat dan tombol **Admin** ditampilkan. Jika tidak, server mencoba autentikasi akun pengguna biasa. Isi kedua variabel admin tersebut di Environment Variables Vercel (dan `.env` lokal), lalu redeploy. Tombol **Keluar akun** mengakhiri sesi untuk kedua jenis akun. Password akun pengguna tidak dapat direset lewat UI saat ini.

## Multi-provider API & Admin Control

Setelah autentikasi admin berhasil, tombol Admin muncul dan endpoint pengaturan tetap dilindungi sesi admin di server. Login/pendaftaran pengguna biasa tidak memberikan akses ke pengaturan admin. Profil koneksi memformat nilai API yang berbentuk objek agar tidak tampil sebagai teks `[object Object]`; rank provider dipetakan ke tier/divisi internal sebelum ditampilkan pada overlay.

Di Admin → API Provider Management tersedia:

- **Otomatis**: memakai provider prioritas dan berpindah setelah jumlah error beruntun mencapai ambang.
- **Manual**: memakai provider yang dipilih admin.
- Ambang error dapat diatur 1–10 dan cooldown 30–3600 detik.
- Error report, total sukses/gagal provider, status kesehatan, dan riwayat failover disimpan pada row pengaturan global Supabase (`owner_key = __settings__`). Sinkronisasi akun Kazumi personal juga tercatat di Admin dengan penghitung terpisah, tetapi tidak mengubah status kesehatan atau memicu failover global.

Provider:

- **Rone Arena** tetap menangani OTP dan login akun MLBB. Pengambilan profil/season/match melalui Rone tetap menjadi provider awal.
- **Kazumi Engine** digunakan sebagai sumber rank dan statistik ranked saat provider tersebut aktif. Deploy repository Kazumi sebagai service terpisah, lalu isi `KAZUMI_API_URL` dengan base URL deployment-nya (tanpa `/api/data`). Endpoint yang dipakai adalah `GET /api/data?id=<RoleID>&server=<ZoneID>`.

Environment tambahan di Vercel:

- `KAZUMI_API_URL` — base URL service Kazumi yang sudah di-deploy.

Catatan integrasi: repository Kazumi bukan layanan hosted publik yang otomatis tersedia; admin perlu mengisi `KAZUMI_API_URL`. Sinkronisasi Kazumi tersimpan pada row overlay milik user ID tersebut, termasuk baseline statistik, ringkasan sesi, dan riwayat perubahan Win/Lose. Pengaturan provider global menentukan provider yang dipakai user; pilihan provider tidak ditampilkan kepada user. Dashboard mencoba refresh otomatis setiap 60 detik; endpoint Browser Source OBS juga memicu sinkronisasi server berkala sehingga overlay tetap diperbarui saat dashboard ditutup. **Refresh Manual** tetap tersedia. Jika request gagal, statistik valid terakhir tetap tersimpan dan ditampilkan. Overlay token yang sudah ada tetap sama saat akun diganti atau diputus; token baru hanya dibuat melalui aksi **Ganti link**. Endpoint Kazumi tidak menyediakan riwayat match individual. Migration `20261230020000_kazumi_account_sync.sql` wajib dijalankan di Supabase sebelum fitur ini dipakai.

## Statistik Kazumi, riwayat, dan VIP

Jalankan migrasi `20261230030000_kazumi_statistics_history.sql` setelah migrasi sebelumnya. Migrasi ini menambah baseline, sesi, riwayat agregat, dan kolom `user_accounts.is_vip`.

Kazumi hanya mengembalikan total statistik pada endpoint yang digunakan project ini, bukan daftar match individual. Karena itu riwayat disusun dari selisih total Win/Lose antar sinkronisasi. Jika beberapa match terjadi di antara dua polling, jumlah W/L harian tetap dicatat tetapi urutan dan streak ditandai tidak diketahui, bukan ditebak. Reset Sesi menyimpan statistik terbaru sebagai baseline sesi baru tanpa menghapus riwayat sebelumnya.

Admin dapat memberikan atau mencabut VIP dari panel Admin → VIP Access dengan username pengguna. Kustomisasi logo, banner, dan teks VIP diperiksa lagi di backend sebelum disimpan.
