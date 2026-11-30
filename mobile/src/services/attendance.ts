import { File } from 'expo-file-system';

import { supabase } from '@/lib/supabase';
import { ApiError, requestApi, requireAccessToken, signOutForUnauthorized } from '@/services/api';
import {
  attendanceDateInJakarta,
  getJpegValidationError,
  MAX_ATTENDANCE_PHOTO_BYTES,
} from '@/services/attendanceValidation';

const ATTENDANCE_PHOTO_BUCKET = 'attendance-photos';

export interface AttendanceRecord {
  id: string;
  employee_id: string;
  type: 'check_in' | 'check_out';
  attendance_date: string;
  checked_at: string;
  photo_captured_at: string | null;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy_m: number | null;
  distance_to_office_m: number | null;
  verification_status: 'verified' | 'rejected' | 'pending';
  photo_url: string | null;
}

export interface AttendanceLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: string;
}

export interface TodayAttendance {
  checkIn: AttendanceRecord | null;
  checkOut: AttendanceRecord | null;
}

function parseAttendanceRecord(value: unknown): AttendanceRecord {
  if (!value || typeof value !== 'object') {
    throw new Error('Server mengembalikan data riwayat yang tidak valid.');
  }
  const item = value as Record<string, unknown>;
  if (
    typeof item.id !== 'string' ||
    typeof item.employee_id !== 'string' ||
    (item.type !== 'check_in' && item.type !== 'check_out') ||
    typeof item.attendance_date !== 'string' ||
    typeof item.checked_at !== 'string' ||
    (item.photo_captured_at !== null && typeof item.photo_captured_at !== 'string') ||
    (item.latitude !== null && typeof item.latitude !== 'number') ||
    (item.longitude !== null && typeof item.longitude !== 'number') ||
    (item.gps_accuracy_m !== null && typeof item.gps_accuracy_m !== 'number') ||
    (item.distance_to_office_m !== null && typeof item.distance_to_office_m !== 'number') ||
    (item.verification_status !== 'verified' &&
      item.verification_status !== 'rejected' &&
      item.verification_status !== 'pending') ||
    (item.photo_url !== undefined && item.photo_url !== null && typeof item.photo_url !== 'string')
  ) {
    throw new Error('Server mengembalikan data riwayat yang tidak valid.');
  }

  return {
    id: item.id,
    employee_id: item.employee_id,
    type: item.type,
    attendance_date: item.attendance_date,
    checked_at: item.checked_at,
    photo_captured_at: item.photo_captured_at,
    latitude: item.latitude,
    longitude: item.longitude,
    gps_accuracy_m: item.gps_accuracy_m,
    distance_to_office_m: item.distance_to_office_m,
    verification_status: item.verification_status,
    photo_url: item.photo_url ?? null,
  } as AttendanceRecord;
}

export async function getAttendanceHistory(): Promise<AttendanceRecord[]> {
  try {
    const { accessToken } = await requireAccessToken();
    const response = await requestApi('/api/attendance/history?limit=100', accessToken);
    const result: unknown = await response.json();
    if (!Array.isArray(result)) {
      throw new Error('Server mengembalikan format riwayat yang tidak valid.');
    }
    return result.map(parseAttendanceRecord);
  } catch (error) {
    await signOutForUnauthorized(error);
    throw error;
  }
}

export function getTodayAttendance(
  records: AttendanceRecord[],
  now: Date = new Date()
): TodayAttendance {
  const today = attendanceDateInJakarta(now);
  const todaysRecords = records.filter((record) => record.attendance_date === today);
  return {
    checkIn: todaysRecords.find((record) => record.type === 'check_in') ?? null,
    checkOut: todaysRecords.find((record) => record.type === 'check_out') ?? null,
  };
}

async function removeUnrecordedPhoto(path: string): Promise<void> {
  const { error } = await supabase.storage.from(ATTENDANCE_PHOTO_BUCKET).remove([path]);
  if (error) {
    console.error('Cleanup failed for an unrecorded attendance photo', error.message);
  }
}

async function validateAndReadPhoto(uri: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = new File(uri);
  if (file.size > MAX_ATTENDANCE_PHOTO_BYTES) {
    throw new Error('Ukuran selfie tidak boleh melebihi 5 MB.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const validationError = getJpegValidationError(file.size, bytes.subarray(0, 3));
  if (validationError) throw new Error(validationError);
  return bytes;
}

function assertPhotoPath(path: string, userId: string, type: 'check_in' | 'check_out'): void {
  const parts = path.split('/');
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    parts.length !== 3 ||
    parts[0] !== userId ||
    !uuidPattern.test(parts[1] ?? '') ||
    parts[2] !== `${type}.jpg`
  ) {
    throw new Error('Server mengembalikan referensi selfie yang tidak valid.');
  }
}

export async function submitAttendance(
  type: 'check_in' | 'check_out',
  location: AttendanceLocation,
  photoUri: string
): Promise<AttendanceRecord> {
  const bytes = await validateAndReadPhoto(photoUri);
  const { accessToken, userId } = await requireAccessToken();
  let photoPath: string | null = null;
  let attendanceCommitted = false;
  let unauthorized = false;

  try {
    const intentResponse = await requestApi('/api/attendance/photo-upload', accessToken, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type }),
    });
    const intent: unknown = await intentResponse.json();
    if (
      !intent ||
      typeof intent !== 'object' ||
      !('photo_path' in intent) ||
      typeof intent.photo_path !== 'string'
    ) {
      throw new Error('Server mengembalikan referensi selfie yang tidak valid.');
    }

    photoPath = intent.photo_path;
    assertPhotoPath(photoPath, userId, type);

    const { error: uploadError } = await supabase.storage
      .from(ATTENDANCE_PHOTO_BUCKET)
      .upload(photoPath, bytes, { contentType: 'image/jpeg', upsert: false });
    if (uploadError) {
      throw new Error(`Selfie gagal diupload ke penyimpanan privat: ${uploadError.message}`);
    }

    const response = await requestApi(`/api/attendance/${type === 'check_in' ? 'check-in' : 'check-out'}`, accessToken, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...location, photo_path: photoPath }),
    });
    attendanceCommitted = true;
    const result: unknown = await response.json();
    const attendance = parseAttendanceRecord(result);
    if (
      attendance.employee_id !== userId ||
      attendance.type !== type ||
      attendance.verification_status !== 'verified' ||
      attendance.latitude === null ||
      attendance.longitude === null ||
      attendance.gps_accuracy_m === null ||
      !attendance.photo_captured_at
    ) {
      throw new Error('Server belum mengembalikan presensi terverifikasi.');
    }
    return attendance;
  } catch (error) {
    unauthorized = error instanceof ApiError && error.status === 401;
    if (photoPath && !attendanceCommitted) {
      await removeUnrecordedPhoto(photoPath);
    }
    if (unauthorized) await signOutForUnauthorized(error);
    throw error;
  }
}
