# ArenaFlow — Multi-Akun MLBB

## Fitur yang terintegrasi

- Tambah akun AF V1 menggunakan Game ID + Zone ID dari tab **Akun**.
- Beberapa akun MLBB disimpan per pengguna ArenaFlow; satu akun dapat aktif pada satu waktu.
- Pindah akun dari bagian **Kelola Akun** tanpa menghapus data sesi akun lain.
- Statistik WIN/LOSE otomatis dan input manual disimpan per akun di Supabase.
- Reset sesi hanya mereset statistik akun yang sedang aktif.
- Sinkronisasi Browser Source tetap menggunakan overlay ID yang sudah ada; konfigurasi tema, animasi, target, dan pengaturan overlay tidak dibuat ulang saat berpindah akun.

## Database

Migration `supabase/migrations/20270101000000_multi_mlbb_accounts.sql` membuat tabel `public.mlbb_accounts`, indeks akun aktif, RLS, dan backfill akun AF V1 lama.

**Jika migration ini sudah pernah berhasil dijalankan pada project Supabase kamu, jangan jalankan ulang.** Pastikan tabel `mlbb_accounts` masih ada. Migration tetap disertakan di repository untuk instalasi project baru.

## Deploy setelah migration

1. Commit/push seluruh file project ini ke repository ArenaFlow.
2. Pastikan environment Vercel tetap berisi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` yang sama dengan deployment sebelumnya.
3. Deploy/redeploy Vercel.
4. Masuk ke ArenaFlow, buka tab **Akun**, (admin harus mengaktifkan **AF V1** di Admin → API Provider Management).
5. Hubungkan akun pertama atau pilih akun tersimpan. Untuk menambah akun lain, masukkan Game ID dan Zone ID baru lalu tekan **Ganti Akun & Sinkronkan**.
6. Pindah akun dari **Kelola Akun**. Reset sesi dilakukan dari tombol **Reset sesi** dan hanya berlaku untuk akun aktif.

## Batasan dan catatan

- Multi-akun saat ini mengelola akun AF V1. Alur AF V2/MLBB API Own tidak dialihkan ke tabel `mlbb_accounts`.
- AF V1 hanya menyediakan total WIN/LOSE pada snapshot provider. Jika beberapa pertandingan terjadi di antara dua polling, jumlahnya dapat dihitung, tetapi urutan streak tidak bisa dipastikan; UI menandai streak sebagai tidak diketahui sampai ada hasil tunggal berikutnya.
- Jangan menghapus tabel `overlay_configs` atau kolom `kazumi_*`; keduanya tetap dipakai untuk kompatibilitas overlay lama.
- Backend menggunakan `service_role`; jangan pernah menaruh `SUPABASE_SERVICE_ROLE_KEY` di frontend.

## Pengujian lokal

Jalankan `npm test`. Tes mencakup isolasi statistik antar akun, delta WIN/LOSE, reset per akun, dan hasil render overlay berdasarkan sesi akun aktif.
