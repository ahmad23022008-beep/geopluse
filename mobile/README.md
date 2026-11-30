# GeoPulse Mobile Karyawan

Aplikasi Android native berbasis Expo SDK 58. Aplikasi menggunakan Supabase Auth
yang sama dengan web, API Netlify yang sudah ada, dan bucket Storage privat
`attendance-photos`. Aplikasi ini tidak membuat akun karyawan.

## Konfigurasi lokal

Gunakan Node.js versi 22. Dari folder repository:

```powershell
Copy-Item mobile\.env.example mobile\.env
```

Isi `mobile/.env` dengan nilai konfigurasi publik:

- `EXPO_PUBLIC_SUPABASE_URL`: URL proyek Supabase.
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`: anon/publishable key Supabase.
- `EXPO_PUBLIC_ATTENDANCE_API_URL`: origin HTTPS situs Netlify, tanpa `/api`,
  path, query, atau slash tambahan.

`EXPO_PUBLIC_*` dimasukkan ke aplikasi dan dapat dibaca siapa pun yang
menganalisis APK. Jangan menaruh service-role key, `DATABASE_URL`,
`DIRECT_URL`, token privat, atau rahasia lain di sana. File `.env` lokal
diabaikan Git.

## Menjalankan pada perangkat Android

Pasang dependency dari folder repository:

```powershell
npm ci --prefix mobile
npm run start --prefix mobile
```

Untuk tes perangkat yang menggunakan kamera dan lokasi native, gunakan
development build Expo atau APK preview. Expo Go dapat dipakai untuk percobaan modul Expo yang didukung oleh versi Go
yang cocok, tetapi hasil akhirnya tetap harus diuji pada APK mandiri.

Jika diperlukan development build dengan Expo Dev Client, tambahkan profile
development dan dependency `expo-dev-client` secara terpisah. Untuk uji Android
APK, gunakan profile preview di bawah.

```powershell
cd mobile
npx expo start
```

## Build APK preview

Login ke akun Expo/EAS, kaitkan folder `mobile` dengan proyek Expo sekali saja,
lalu buat APK internal:

```powershell
cd mobile
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest build --platform android --profile preview
```

Profile `preview` menghasilkan APK yang dapat dibagikan untuk uji internal.
Profile `production` menghasilkan Android App Bundle untuk distribusi store.
Jika APK produksi langsung memang diperlukan, ubah `buildType` di `eas.json`
secara sadar sebelum membangun; jangan menggunakan signing credential atau
project ID milik proyek lain.

Environment untuk build cloud harus diatur pada EAS Environment/build profile
atau melalui pengaturan build lokal yang aman. Nilainya tetap publik karena
akan tertanam di klien. Gunakan project URL, anon/publishable key, dan origin
API yang sesuai dengan lingkungan staging/production yang sedang diuji.

## Alur dan batasan

- Login memakai email/password Supabase; tidak ada pendaftaran mandiri.
- Sesi disimpan di AsyncStorage dan refresh token dikelola saat aplikasi aktif.
- GPS hanya diminta saat layar presensi digunakan. Tidak ada geofence kantor
  atau pelacakan background. Backend tetap menjadi penentu validasi koordinat,
  akurasi, urutan, dan waktu presensi.
- Selfie hanya dari kamera depan, tidak ada pemilih galeri. Foto harus JPEG,
  lebih besar dari 0 byte, dan maksimal 5 MB.
- Aplikasi meminta upload intent ke API, lalu mengunggah langsung ke bucket
  privat dengan sesi karyawan dan `upsert: false`. Netlify menerima metadata
  foto dan GPS saja.
- Status hari ini dan riwayat selalu dibaca dari endpoint API yang sudah ada.
- Selfie history menggunakan signed URL sementara dari backend.

Tidak ada backend, migration, policy Storage, atau deployment yang diubah oleh
aplikasi mobile. Uji APK pada Supabase/backend staging, termasuk isolasi foto
antar-karyawan, izin kamera/lokasi, upload, presensi, status setelah relaunch,
dan riwayat sebelum menyatakan aplikasi siap produksi.

## Pemeriksaan lokal

```powershell
npm run typecheck --prefix mobile
npm test --prefix mobile
npm run lint --prefix mobile
npm run build
npm run build --prefix backend
```
