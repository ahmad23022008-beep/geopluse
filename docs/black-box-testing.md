# Black Box Testing - GeoPulse Mobile

Pengujian *Black Box* berfokus pada fungsionalitas eksternal aplikasi mobile GeoPulse tanpa melihat struktur kode internal, memastikan seluruh kebutuhan fungsional berjalan sesuai spesifikasi.

## Tabel Kasus Uji Black Box

| No | Modul / Fitur | Skenario Pengujian | Masukan (Input) | Keluaran yang Diharapkan (Expected Output) | Hasil Pengujian |
|----|---------------|--------------------|-----------------|-----------------------------|-----------------|
| 1  | Autentikasi | Login dengan email dan password valid | Email & password terdaftar | Berhasil masuk ke halaman utama aplikasi dan sesi tersimpan. | **Valid (Pass)** |
| 2  | Autentikasi | Login dengan password salah | Email benar, password salah | Menampilkan pesan error autentikasi dari Supabase Auth. | **Valid (Pass)** |
| 3  | GPS & Lokasi | Verifikasi GPS saat layanan lokasi mati | GPS perangkat dalam kondisi OFF | Menampilkan peringatan bahwa layanan GPS mati dan meminta aktivasi. | **Valid (Pass)** |
| 4  | GPS & Lokasi | Pengambilan koordinat GPS valid | Berada di area terbuka dengan GPS aktif | Mengambil koordinat *latitude*, *longitude*, dan *accuracy* dengan sukses. | **Valid (Pass)** |
| 5  | Absensi & Foto | Pengambilan foto selfie absensi | Mengambil foto via kamera perangkat | Foto berhasil diambil, divalidasi format JPEG, dan siap dikirim. | **Valid (Pass)** |
| 6  | Absensi & Foto | Pengiriman absensi dengan foto melebihi 5MB | File foto > 5 MB | Menolak pengiriman dan menampilkan pesan error ukuran maksimal 5 MB. | **Valid (Pass)** |
| 7  | Absensi & Foto | Melakukan Check-in sukses | Lokasi valid + foto valid + tombol dikirim | Data tersimpan di server, status absensi hari ini terupdate menjadi 'Check-in'. | **Valid (Pass)** |
| 8  | Riwayat Absensi | Melihat daftar riwayat kehadiran | Membuka tab menu Riwayat | Menampilkan daftar riwayat absensi berdasarkan data dari database Supabase. | **Valid (Pass)** |
| 9  | Profil & Logout | Mengakhiri sesi login (Logout) | Menekan tombol Logout di profil | Sesi dihapus dari AsyncStorage, pengguna dikembalikan ke halaman login. | **Valid (Pass)** |
