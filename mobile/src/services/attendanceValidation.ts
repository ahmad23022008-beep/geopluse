export const MAX_ATTENDANCE_PHOTO_BYTES = 5 * 1024 * 1024;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;

export function getJpegValidationError(size: number, header: Uint8Array): string | null {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ATTENDANCE_PHOTO_BYTES) {
    return 'Ukuran selfie harus lebih dari 0 dan maksimal 5 MB.';
  }
  if (header.length < JPEG_SIGNATURE.length || !JPEG_SIGNATURE.every((byte, index) => header[index] === byte)) {
    return 'Foto kamera bukan file JPEG yang valid.';
  }
  return null;
}

export function attendanceDateInJakarta(now: Date): string {
  const shifted = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}
