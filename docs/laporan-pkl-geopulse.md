# Laporan Audit Teknis dan Keamanan Proyek GeoPulse (Mobile & Backend)

## 1. Arsitektur & Tech Stack Mobile

### Daftar Library Utama (`mobile/package.json`)
- **Expo Framework**: `~58.1.0` (Expo Router `~58.0.33`, Expo Core `~58.1.0`)
- **React & React Native**: `react: 19.3.0`, `react-native: 0.88.1`
- **Autentikasi & Database Klien**: `@supabase/supabase-js: ^2.120.0`, `@react-native-async-storage/async-storage: 2.2.0`, `react-native-url-polyfill: ^4.0.0`
- **Perangkat & Sensor**: `expo-location: ~58.0.23` (GPS/Lokasi), `expo-camera: ~58.0.14` (Kamera/Selfie), `expo-device: ~58.0.5`, `expo-file-system: ~58.0.15`
- **UI & Navigasi**: `expo-router`, `react-native-safe-area-context: ~5.11.1`, `react-native-screens: ~4.30.1`, `react-native-reanimated: 4.7.1`

### Gambaran Arsitektur Sistem & Struktur Folder
Aplikasi mobile GeoPulse menggunakan arsitektur *Client-Server Hybrid* yang terintegrasi dengan ekosistem Supabase dan Backend API (Express.js di Netlify Functions).
- **Lapisan UI Mobile (`mobile/src/app/` & `mobile/src/components/`)**: Menggunakan file-based routing Expo Router (`index.tsx`, `login.tsx`, `verify-gps.tsx`, tab `(tabs)/history.tsx`, `(tabs)/index.tsx`, `(tabs)/profile.tsx`).
- **Lapisan State & Provider (`mobile/src/providers/`)**: Mengelola sesi autentikasi global (`AuthProvider.tsx`) melalui `supabase.auth.onAuthStateChange` dan integrasi `AppState`.
- **Lapisan Service (`mobile/src/services/`)**:
  - `api.ts`: Pemanggilan HTTP terpusat ke Backend API dengan Bearer Token Supabase.
  - `attendance.ts`: Pengiriman data presensi (check-in/check-out) dan interaksi Supabase Storage.
  - `attendanceValidation.ts`: Validasi integritas foto JPEG (maksimal 5 MB).
  - `employee.ts`: Pengambilan profil karyawan.
- **Lapisan Backend (`backend/src/`)**: Express API memvalidasi Bearer JWT Supabase, menggunakan Prisma ORM dengan database PostgreSQL Supabase untuk mencatat tabel `attendance`, `employees`, dan `offices`.

---

## 2. Audit Keamanan & Kredensial (READ-ONLY)

### Pemeriksaan Konfigurasi & `.gitignore`
- **Kredensial & Env**: Variabel rahasia seperti `SERVICE_ROLE_KEY` atau password database tidak pernah di-hardcode di kode client (`mobile/`). Klien hanya menggunakan variabel publik (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_ATTENDANCE_API_URL`).
- **`.gitignore`**: File `.env`, `.env*.local`, dan `node_modules/` telah terdaftar dengan benar.

### Izin Perangkat (*Permissions*)
- Lokasi dan kamera dideklarasikan dalam `mobile/app.json`. Saat izin ditolak, aplikasi mengarahkan pengguna ke pengaturan perangkat via `Linking.openSettings()`.

### Penyimpanan Sesi Lokal
- Menggunakan `@react-native-async-storage/async-storage` standar Supabase.

### Validasi Input & GPS
- Koordinat GPS di `verify-gps.tsx` dan backend divalidasi ketat (latitude `-90` s.d. `90`, longitude `-180` s.d. `180`, akurasi positif `> 0`). Timeout GPS diatur 8 detik dengan fallback `getLastKnownPositionAsync`.

### Tabel Temuan Keamanan
| No | Nama File & Nomor Baris | Temuan / Masalah | Tingkat Risiko | Rekomendasi Perbaikan |
|----|-------------------------|------------------|----------------|------------------------|
| 1  | `mobile/src/lib/supabase.ts` (Baris 1-2) | *Fallback string* URL dan Anon Key hardcoded di kode sumber. | **Sedang** | Hapus fallback string agar aplikasi gagal memuat (fail-fast) jika env tidak terkonfigurasi. |
| 2  | `mobile/app.json` | Konfigurasi izin kamera dan lokasi menggunakan string statis. | **Rendah** | Pastikan pesan izin jelas sesuai kebijakan toko aplikasi. |

---

## 3. Alur Kerja GPS, Absensi & Sinkronisasi Backend/Supabase

1. **Pengambilan GPS**: Aplikasi memanggil `Location.getCurrentPositionAsync` (timeout 8s, fallback `getLastKnownPositionAsync`).
2. **Validasi & Foto Selfie**: Koordinat dan foto JPEG divalidasi (`getJpegValidationError`).
3. **Pengiriman Data**: Payload dikirim via POST ke backend Netlify (`/api/attendance`) menyertakan token Supabase.
4. **Verifikasi & Penyimpanan**: Backend memvalidasi JWT, mengunggah foto ke Supabase Storage, dan mencatat ke tabel `attendance` via Prisma.
5. **Sinkronisasi Real-time**: Data di database Supabase langsung dibaca oleh aplikasi desktop **Vanguard FieldOps**.

### Daftar Tabel Supabase & Endpoint API
- **Tabel**: `auth.users`, `public.employees`, `public.offices`, `public.attendance`.
- **Endpoint**: `POST /api/attendance`, `GET /api/attendance/history`, `GET /api/attendance/today`.

---

## 4. Use Case Diagram Sisi Mobile (Karyawan)

### 1. Kode PlantUML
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

### 2. Kode Mermaid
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
