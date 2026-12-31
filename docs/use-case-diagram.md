# Use Case Diagram - GeoPulse Mobile

Dokumen ini berisi Use Case Diagram untuk aplikasi mobile **GeoPulse** (Sisi Karyawan) lengkap dengan deskripsi aktor, use case, serta kode sumber format PlantUML dan Mermaid.

## 1. Deskripsi Aktor & Use Case
- **Aktor**: Karyawan (Field Worker / Pegawai Lapangan)
- **Use Case Utama**:
  1. **Login / Autentikasi**: Karyawan memasukkan kredensial (email & password) untuk masuk ke aplikasi melalui Supabase Auth.
  2. **Verifikasi GPS & Ambil Lokasi**: Sistem meminta izin perangkat, memeriksa layanan GPS, dan mengambil koordinat latitude, longitude, serta akurasi GPS.
  3. **Ambil Foto Selfie Absensi**: Karyawan mengambil foto bukti presensi menggunakan kamera (`expo-camera`) yang divalidasi format JPEG dan ukurannya (maks 5MB).
  4. **Kirim Data Absensi (Check-in/Out)**: Mengirimkan payload presensi (koordinat, timestamp, foto) ke Backend API Netlify.
  5. **Kirim Telemetri Posisi GPS**: Mengirimkan posisi terkini karyawan secara berkala untuk keperluan pemantauan *real-time* oleh aplikasi desktop Vanguard FieldOps.
  6. **Lihat Riwayat Absensi**: Menampilkan daftar riwayat kehadiran karyawan dari database Supabase.
  7. **Lihat & Kelola Profil / Logout**: Menampilkan informasi profil karyawan dan tombol untuk mengakhiri sesi (logout).

---

## 2. Kode PlantUML
```plantuml
@startuml
left to right direction
skinparam packageStyle rectangle

actor "Karyawan" as Employee

rectangle "GeoPulse Mobile App (Karyawan)" {
  usecase "Login / Autentikasi" as UC1
  usecase "Verifikasi GPS & Ambil Lokasi" as UC2
  usecase "Ambil Foto Selfie Absensi" as UC3
  usecase "Kirim Data Absensi (Check-in/Out)" as UC4
  usecase "Kirim Telemetri Posisi GPS" as UC5
  usecase "Lihat Riwayat Absensi" as UC6
  usecase "Lihat & Kelola Profil / Logout" as UC7
}

Employee --> UC1
Employee --> UC2
Employee --> UC3
Employee --> UC4
Employee --> UC5
Employee --> UC6
Employee --> UC7

UC2 ..> UC3 : include
UC3 ..> UC4 : include
@enduml
```

---

## 3. Kode Mermaid
```mermaid
graph TD
    actor Karyawan as K

    subgraph "GeoPulse Mobile App (Karyawan)"
        UC1[Login / Autentikasi]
        UC2[Verifikasi GPS & Ambil Lokasi]
        UC3[Ambil Foto Selfie Absensi]
        UC4[Kirim Data Absensi Check-in/Out]
        UC5[Kirim Telemetri Posisi GPS]
        UC6[Lihat Riwayat Absensi]
        UC7[Lihat & Kelola Profil / Logout]
    end

    K --> UC1
    K --> UC2
    K --> UC3
    K --> UC4
    K --> UC5
    K --> UC6
    K --> UC7

    UC2 -.->|include| UC3
    UC3 -.->|include| UC4
```
