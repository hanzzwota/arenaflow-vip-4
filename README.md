# ARENAFLOW

Counter manual, sinkronisasi akun Mobile Legends, dan overlay OBS. Domain aplikasi: [arenaflow-phi.vercel.app](https://arenaflow-phi.vercel.app).

## Deploy di Vercel

Hubungkan repo ini ke Vercel dan deploy dari branch `main`. Fungsi API berada di `api/`; OTP dan login memakai Rone Arena API melalui fungsi serverless same-origin. Token login disimpan dalam cookie `HttpOnly`, bukan di JavaScript browser atau memori global fungsi.

Agar link Browser Source OBS dan antrean VIP tersimpan lintas invocation, hubungkan Upstash Redis melalui **Vercel Project → Storage → Connect Store**. Pastikan environment variables `KV_REST_API_URL` dan `KV_REST_API_TOKEN` tersedia untuk environment deployment, lalu redeploy. Sampai Redis terhubung, API akun tetap dapat digunakan tetapi penyimpanan overlay akan menampilkan instruksi konfigurasi dan tidak mengklaim link OBS sudah tersimpan.

Setelah deploy:

- Buka [aplikasi ARENAFLOW](https://arenaflow-phi.vercel.app), masuk ke **Akun MLBB**, isi Game ID dan Zone ID, lalu tekan **Kirim kode ke mail in-game**. Kode tidak dikirim selama tes deployment; permintaan OTP baru terjadi saat tombol itu ditekan.
- Buka **Overlay** dan salin URL Browser Source ke OBS. Untuk OBS, gunakan link utama; link antrean VIP tersedia di bagian antrean.
- Jika API mengembalikan 404 pada deployment, pastikan root proyek Vercel menunjuk ke root repo dan deploy terbaru sudah selesai.

## Pengembangan lokal

Butuh Node.js 18+. Jalankan `node server.js`, lalu buka `http://localhost:3000`. Server lokal menerima jalur `/api/local/...` yang sama dengan frontend. Penyimpanan lokal untuk overlay ditulis ke `overlay.json`, yang tidak boleh di-commit.

## Catatan

- Data akun bersumber dari [Rone Arena API](https://arena.rone.dev), layanan pihak ketiga yang tidak resmi.
- Emblem rank adalah aset milik pemilik game; game data © Moonton.
- Overlay OBS di deployment Vercel memerlukan Upstash Redis; penyimpanan filesystem atau memori fungsi serverless tidak dianggap persisten.
