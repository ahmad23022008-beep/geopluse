# White Box Testing - GeoPulse Mobile & Backend

Pengujian *White Box* berfokus pada struktur logika internal kode program, pengujian jalur cabang (branch/path coverage), serta fungsi-fungsi penanganan error pada proyek **GeoPulse**.

## 1. Pengujian Validasi Foto JPEG (`mobile/src/services/attendanceValidation.ts`)

### Kode yang Diuji (`getJpegValidationError`):
```typescript
export function getJpegValidationError(size: number, header: Uint8Array): string | null {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ATTENDANCE_PHOTO_BYTES) {
    return 'Ukuran selfie harus lebih dari 0 dan maksimal 5 MB.';
  }
  if (header.length < JPEG_SIGNATURE.length || !JPEG_SIGNATURE.every((byte, index) => header[index] === byte)) {
    return 'Foto kamera bukan file JPEG yang valid.';
  }
  return null;
}
```

### Tabel Kasus Uji White Box (Branch Coverage):

| No | Nama Fungsi | Skenario Pengujian (Path / Logic Condition) | Nilai Parameter Input | Jalur Eksekusi (Branch Taken) | Hasil Diharapkan | Status |
|----|-------------|---------------------------------------------|------------------------|-------------------------------|------------------|--------|
| 1  | `getJpegValidationError` | Size negatif / nol | `size = 0`, `header = [0xff, 0xd8, 0xff]` | IF (1a) `size <= 0` = TRUE | Return error ukuran | **Pass** |
| 2  | `getJpegValidationError` | Size melebihi batas 5MB | `size = 6000000`, `header = [0xff, 0xd8, 0xff]` | IF (1b) `size > MAX` = TRUE | Return error ukuran | **Pass** |
| 3  | `getJpegValidationError` | Header bukan JPEG (Signature Mismatch) | `size = 1000`, `header = [0x89, 0x50, 0x4e]` (PNG) | IF (2) `JPEG_SIGNATURE match` = FALSE | Return error bukan JPEG | **Pass** |
| 4  | `getJpegValidationError` | Ukuran dan Header valid | `size = 2000000`, `header = [0xff, 0xd8, 0xff]` | Kedua IF = FALSE -> return null | Return `null` (Valid) | **Pass** |

---

## 2. Pengujian Validasi Koordinat GPS (`mobile/src/app/verify-gps.tsx`)

### Logika Cabang yang Diuji:
```typescript
if (
  !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
  !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
  !Number.isFinite(accuracy) || accuracy === null || accuracy <= 0
) {
  throw new Error('Perangkat belum memberikan koordinat dan akurasi GPS yang valid.');
}
```

### Tabel Kasus Uji White Box:

| No | Modul Logika | Input `(latitude, longitude, accuracy)` | Kondisi Logika yang Terpemicu | Hasil Diharapkan | Status |
|----|--------------|-----------------------------------------|--------------------------------|------------------|--------|
| 1  | Validasi GPS | `(NaN, 106.845, 10)` | `!Number.isFinite(latitude)` = TRUE | Lempar Error GPS Tidak Valid | **Pass** |
| 2  | Validasi GPS | `(-95.0, 106.845, 10)` | `latitude < -90` = TRUE | Lempar Error GPS Tidak Valid | **Pass** |
| 3  | Validasi GPS | `(-6.200, 200.0, 10)` | `longitude > 180` = TRUE | Lempar Error GPS Tidak Valid | **Pass** |
| 4  | Validasi GPS | `(-6.200, 106.845, 0)` | `accuracy <= 0` = TRUE | Lempar Error GPS Tidak Valid | **Pass** |
| 5  | Validasi GPS | `(-6.200, 106.845, 12.5)` | Semua kondisi invalid = FALSE | Koordinat diterima & diproses | **Pass** |

---

## 3. Pengujian Otorisasi Middleware Backend (`backend/src/auth.ts`)

### Logika Cabang yang Diuji:
- Memeriksa skenario Bearer token kosong, format token invalid, serta payload JWT signature/claims.
- Uji integrasi internal menggunakan unit test suite runner backend (`backend/src/tests/api.test.ts`).
