# Activity Diagram - GeoPulse Mobile (Proses Presensi & GPS)

Dokumen ini berisi Activity Diagram untuk alur proses presensi (Check-in/Check-out) dengan verifikasi GPS dan foto selfie pada aplikasi mobile GeoPulse.

## 1. Deskripsi Alur Aktivitas
1. Karyawan membuka menu presensi / verifikasi GPS.
2. Sistem mengecek status layanan lokasi (GPS aktif/mati) dan izin akses (*permissions*).
3. Jika GPS mati atau izin ditolak, sistem menampilkan pesan error dan mengarahkan ke pengaturan perangkat.
4. Jika GPS aktif dan izin diberikan, sistem mengambil koordinat (*latitude*, *longitude*, dan *accuracy*).
5. Sistem memvalidasi rentang koordinat dan nilai akurasi (timeout 8 detik dengan fallback posisi terakhir).
6. Karyawan mengambil foto selfie menggunakan kamera perangkat.
7. Sistem memvalidasi format foto (signature JPEG) dan ukuran file (maksimal 5 MB).
8. Sistem mengirimkan data presensi (koordinat, foto, waktu) ke Backend API via token otorisasi Supabase.
9. Backend memvalidasi JWT, mengunggah foto ke Supabase Storage, dan menyimpan catatan ke database PostgreSQL.
10. Sistem menampilkan status berhasil dan memperbarui riwayat presensi.

---

## 2. Kode PlantUML
```plantuml
@startuml
skinparam defaultTextAlignment center

|Karyawan|
start
:Buka menu presensi / Verifikasi GPS;

|Sistem Mobile|
:Cek status GPS & Izin Lokasi;
if (GPS aktif & Izin diberikan?) then (tidak)
  :Tampilkan Error / Minta Izin;
  stop
else (ya)
  :Ambil koordinat GPS (getCurrentPosition);
  if (Timeout / Sinyal lemah?) then (ya)
    :Ambil fallback posisi terakhir (getLastKnown);
  else (tidak)
  endif
  :Validasi koordinat & akurasi GPS;
  :Aktifkan kamera & Ambil foto selfie;
  :Validasi ukuran & format file foto (JPEG);
  
  |Backend / Supabase|
  :Kirim payload presensi & token auth;
  :Validasi JWT & Unggah foto ke Storage;
  :Simpan record attendance ke Database;
  
  |Sistem Mobile|
  :Tampilkan konfirmasi sukses presensi;
  stop
endif
@enduml
```

---

## 3. Kode Mermaid
```mermaid
graph TD
    Start([Mulai]) --> Open[Karyawan buka menu presensi / Verifikasi GPS]
    Open --> CheckGPS[Sistem cek status GPS & Izin Lokasi]
    
    CheckGPS -->|Tidak Aktif / Ditolak| ErrorGPS[Tampilkan Error / Arahkan Pengaturan] --> End([Selesai])
    CheckGPS -->|Aktif & Diizinkan| GetLoc[Ambil koordinat GPS & Akurasi]
    
    GetLoc --> TimeoutCheck{Timeout / Sinyal Lemah?}
    TimeoutCheck -->|Ya| Fallback[Ambil Last Known Position] --> ValidateLoc
    TimeoutCheck -->|Tidak| ValidateLoc[Validasi Koordinat & Akurasi GPS]
    
    ValidateLoc --> Cam[Buka Kamera & Ambil Foto Selfie]
    Cam --> ValidatePhoto[Validasi Format JPEG & Ukuran maks 5MB]
    
    ValidatePhoto --> SendAPI[Kirim payload presensi & Bearer Token ke Backend]
    
    subgraph Backend / Supabase
        SendAPI --> Auth[Validasi JWT & Otorisasi]
        Auth --> Storage[Unggah Foto ke Supabase Storage]
        Storage --> DB[Simpan Data ke Tabel Attendance]
    end
    
    DB --> Success[Tampilkan Status Sukses Presensi] --> End
```
