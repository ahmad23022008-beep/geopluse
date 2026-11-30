// src/services/attendanceService.ts
import { supabase } from '../lib/supabase';
import { calculateDistanceMeters } from '../utils/calculateDistanceMeters';

// =====================================================
// TYPES — sesuai struktur tabel Supabase kamu
// =====================================================
export interface EmployeeDB {
  id: string;
  employee_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  photo_url: string | null;
  department: string;
  position: string;
  role: string;
  office_location: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AttendanceDB {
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
  is_within_geofence: boolean | null;
  office_id: string | null;
  address_label: string | null;
  verification_status: 'verified' | 'rejected' | 'pending';
  note: string | null;
  photo_url?: string | null;
}

export type VerifiedAttendanceDB = AttendanceDB & {
  photo_captured_at: string;
  latitude: number;
  longitude: number;
  gps_accuracy_m: number;
  verification_status: 'verified';
};

export interface AttendancePhotoEvidence {
  id: string;
  employee_id: string;
  type: 'check_in' | 'check_out';
  attendance_date: string;
  checked_at: string;
  photo_captured_at: string;
  photo_url: string;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy_m: number | null;
  distance_to_office_m: number | null;
}

const ATTENDANCE_PHOTO_BUCKET = 'attendance-photos';
const MAX_ATTENDANCE_PHOTO_BYTES = 5 * 1024 * 1024;

async function getApiErrorMessage(response: Response, fallback: string): Promise<string> {
  const result: unknown = await response.json().catch(() => null);
  if (
    result && typeof result === 'object' && 'message' in result &&
    typeof result.message === 'string'
  ) {
    return result.message;
  }
  return `${fallback} (${response.status}).`;
}

async function signOutForInvalidSession(message: string): Promise<never> {
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(`${message} Gagal mengakhiri sesi: ${error.message}`);
  }
  throw new Error(message);
}

async function cleanupUploadedPhoto(path: string): Promise<void> {
  const { error } = await supabase.storage.from(ATTENDANCE_PHOTO_BUCKET).remove([path]);
  if (error) {
    console.error('Failed to clean up an unrecorded attendance photo', path, error.message);
  }
}

async function validateJpegPhoto(photo: Blob): Promise<void> {
  if (photo.size <= 0 || photo.size > MAX_ATTENDANCE_PHOTO_BYTES) {
    throw new Error('Ukuran foto harus lebih dari 0 dan tidak melebihi 5 MB.');
  }
  if (photo.type !== 'image/jpeg' || photo.size < 3) {
    throw new Error('Foto presensi harus berformat JPEG.');
  }
  const signature = new Uint8Array(await photo.slice(0, 3).arrayBuffer());
  if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature[2] !== 0xff) {
    throw new Error('Foto presensi harus berformat JPEG.');
  }
}

function isValidAttendanceDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

// =====================================================
// GET EMPLOYEE PROFILE
// =====================================================
export async function getEmployeeProfile(): Promise<EmployeeDB | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    console.warn('Belum login. Silakan login dulu.');
    return null;
  }

  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .eq('id', user.id)
    .single();

  if (error) {
    console.error('Gagal ambil profile:', error);
    return null;
  }
  return data;
}

// =====================================================
// GET ATTENDANCE HISTORY
// =====================================================
export async function getAttendanceHistory(
  limit = 30
): Promise<AttendanceDB[]> {
  const apiUrl = import.meta.env.VITE_ATTENDANCE_API_URL?.replace(/\/+$/, '');
  if (!apiUrl) {
    throw new Error('Layanan riwayat absensi backend belum dikonfigurasi.');
  }

  const { data, error: sessionError } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (sessionError || !accessToken) {
    throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
  }

  const response = await fetch(
    `${apiUrl}/api/attendance/history?limit=${encodeURIComponent(String(limit))}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        throw new Error(`Sesi login tidak valid dan gagal diakhiri: ${signOutError.message}`);
      }
      throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
    }
    const message =
      result && typeof result === 'object' && 'message' in result &&
      typeof result.message === 'string'
        ? result.message
        : `Server riwayat absensi menolak permintaan (${response.status}).`;
    throw new Error(message);
  }
  if (!Array.isArray(result)) {
    throw new Error('Server mengembalikan daftar riwayat absensi yang tidak valid.');
  }

  return result.map((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('id' in item) ||
      typeof item.id !== 'string' ||
      !('employee_id' in item) ||
      typeof item.employee_id !== 'string' ||
      !('type' in item) ||
      (item.type !== 'check_in' && item.type !== 'check_out') ||
      !('attendance_date' in item) ||
      typeof item.attendance_date !== 'string' ||
      !isValidAttendanceDate(item.attendance_date) ||
      !('checked_at' in item) ||
      typeof item.checked_at !== 'string' ||
      !isValidTimestamp(item.checked_at) ||
      !('latitude' in item) ||
      (item.latitude !== null &&
        (typeof item.latitude !== 'number' ||
          !Number.isFinite(item.latitude) ||
          item.latitude < -90 ||
          item.latitude > 90)) ||
      !('longitude' in item) ||
      (item.longitude !== null &&
        (typeof item.longitude !== 'number' ||
          !Number.isFinite(item.longitude) ||
          item.longitude < -180 ||
          item.longitude > 180)) ||
      !('gps_accuracy_m' in item) ||
      (item.gps_accuracy_m !== null &&
        (typeof item.gps_accuracy_m !== 'number' || !Number.isFinite(item.gps_accuracy_m))) ||
      !('distance_to_office_m' in item) ||
      (item.distance_to_office_m !== null &&
        (typeof item.distance_to_office_m !== 'number' ||
          !Number.isFinite(item.distance_to_office_m))) ||
      !('is_within_geofence' in item) ||
      (item.is_within_geofence !== null && typeof item.is_within_geofence !== 'boolean') ||
      !('office_id' in item) ||
      (item.office_id !== null && typeof item.office_id !== 'string') ||
      !('verification_status' in item) ||
      (item.verification_status !== 'verified' &&
        item.verification_status !== 'rejected' &&
        item.verification_status !== 'pending') ||
      !('address_label' in item) ||
      (item.address_label !== null && typeof item.address_label !== 'string') ||
      !('note' in item) ||
      (item.note !== null && typeof item.note !== 'string') ||
      !('photo_captured_at' in item) ||
      (item.photo_captured_at !== null &&
        (typeof item.photo_captured_at !== 'string' ||
          !isValidTimestamp(item.photo_captured_at))) ||
      !('photo_url' in item) ||
      (item.photo_url !== null && typeof item.photo_url !== 'string')
    ) {
      throw new Error('Server mengembalikan data riwayat absensi yang tidak valid.');
    }

    return {
      id: item.id,
      employee_id: item.employee_id,
      type: item.type,
      attendance_date: item.attendance_date,
      checked_at: item.checked_at,
      latitude: item.latitude,
      longitude: item.longitude,
      gps_accuracy_m: item.gps_accuracy_m,
      distance_to_office_m: item.distance_to_office_m,
      is_within_geofence: item.is_within_geofence,
      office_id: item.office_id,
      verification_status: item.verification_status,
      address_label: item.address_label,
      note: item.note,
      photo_captured_at: item.photo_captured_at,
      photo_url: item.photo_url,
    };
  });
}

// =====================================================
// HITUNG JARAK (Haversine) — antara user & kantor
// =====================================================
export const calculateDistance = calculateDistanceMeters;

export interface AttendanceLocationPayload {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: string;
}

export async function submitAttendance(
  type: 'check-in' | 'check-out',
  location: AttendanceLocationPayload,
  photo: Blob
): Promise<VerifiedAttendanceDB> {
  const apiUrl = import.meta.env.VITE_ATTENDANCE_API_URL?.replace(/\/+$/, '');
  if (!apiUrl) {
    throw new Error('Layanan absensi backend belum dikonfigurasi. Check-in tidak dikirim.');
  }

  await validateJpegPhoto(photo);

  const { data, error: sessionError } = await supabase.auth.getSession();
  const session = data.session;
  const accessToken = session?.access_token;
  if (sessionError || !accessToken) {
    throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
  }

  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
  if (userError || !userData.user || userData.user.id !== session.user.id) {
    await signOutForInvalidSession('Sesi login tidak valid. Silakan masuk kembali.');
  }

  const intentResponse = await fetch(`${apiUrl}/api/attendance/photo-upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: type === 'check-in' ? 'check_in' : 'check_out' }),
  });
  if (!intentResponse.ok) {
    const message = await getApiErrorMessage(intentResponse, 'Server menolak persiapan foto presensi');
    if (intentResponse.status === 401) {
      await signOutForInvalidSession('Sesi login tidak valid. Silakan masuk kembali.');
    }
    throw new Error(message);
  }

  const intentResult: unknown = await intentResponse.json().catch(() => null);
  if (
    !intentResult || typeof intentResult !== 'object' ||
    !('photo_path' in intentResult) || typeof intentResult.photo_path !== 'string'
  ) {
    throw new Error('Server mengembalikan referensi foto presensi yang tidak valid.');
  }
  const photoPath = intentResult.photo_path;
  const photoPathParts = photoPath.split('/');
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    photoPathParts.length !== 3 ||
    photoPathParts[0] !== session.user.id ||
    !uuidPattern.test(photoPathParts[1] ?? '') ||
    photoPathParts[2] !== `${type === 'check-in' ? 'check_in' : 'check_out'}.jpg`
  ) {
    throw new Error('Server mengembalikan referensi foto presensi yang tidak valid.');
  }

  try {
    const { error: uploadError } = await supabase.storage
      .from(ATTENDANCE_PHOTO_BUCKET)
      .upload(photoPath, photo, { contentType: 'image/jpeg', upsert: false });
    if (uploadError) {
      throw new Error('Foto gagal diunggah ke penyimpanan privat. Silakan coba lagi.');
    }
  } catch (error) {
    await cleanupUploadedPhoto(photoPath);
    throw error;
  }
  let attendanceCommitted = false;
  let unauthorized = false;
  try {
    const response = await fetch(`${apiUrl}/api/attendance/${type}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...location,
        photo_path: photoPath,
      }),
    });

    if (!response.ok) {
      unauthorized = response.status === 401;
      throw new Error(await getApiErrorMessage(response, 'Server absensi menolak permintaan'));
    }

    attendanceCommitted = true;
    const result: unknown = await response.json().catch(() => null);
    if (
      !result ||
      typeof result !== 'object' ||
      !('id' in result) ||
      typeof result.id !== 'string' ||
      !('employee_id' in result) ||
      typeof result.employee_id !== 'string' ||
      result.employee_id !== session.user.id ||
      !('type' in result) ||
      result.type !== (type === 'check-in' ? 'check_in' : 'check_out') ||
      !('attendance_date' in result) ||
      typeof result.attendance_date !== 'string' ||
      !isValidAttendanceDate(result.attendance_date) ||
      !('checked_at' in result) ||
      typeof result.checked_at !== 'string' ||
      !isValidTimestamp(result.checked_at) ||
      !('photo_captured_at' in result) ||
      typeof result.photo_captured_at !== 'string' ||
      !isValidTimestamp(result.photo_captured_at) ||
      !('latitude' in result) ||
      typeof result.latitude !== 'number' ||
      !Number.isFinite(result.latitude) ||
      result.latitude < -90 ||
      result.latitude > 90 ||
      !('longitude' in result) ||
      typeof result.longitude !== 'number' ||
      !Number.isFinite(result.longitude) ||
      result.longitude < -180 ||
      result.longitude > 180 ||
      !('gps_accuracy_m' in result) ||
      typeof result.gps_accuracy_m !== 'number' ||
      !Number.isFinite(result.gps_accuracy_m) ||
      result.gps_accuracy_m <= 0 ||
      !('distance_to_office_m' in result) ||
      (result.distance_to_office_m !== null &&
        (typeof result.distance_to_office_m !== 'number' ||
          !Number.isFinite(result.distance_to_office_m))) ||
      !('is_within_geofence' in result) ||
      (result.is_within_geofence !== null && typeof result.is_within_geofence !== 'boolean') ||
      !('office_id' in result) ||
      (result.office_id !== null && typeof result.office_id !== 'string') ||
      !('verification_status' in result) ||
      result.verification_status !== 'verified'
    ) {
      throw new Error('Server belum mengembalikan absensi dengan status verified.');
    }

    return result as VerifiedAttendanceDB;
  } catch (error) {
    if (!attendanceCommitted) {
      await cleanupUploadedPhoto(photoPath);
    }
    if (unauthorized) {
      await signOutForInvalidSession('Sesi login tidak valid. Silakan masuk kembali.');
    }
    throw error;
  }
}

export async function getAdminAttendancePhotos(limit = 50): Promise<AttendancePhotoEvidence[]> {
  const apiUrl = import.meta.env.VITE_ATTENDANCE_API_URL?.replace(/\/+$/, '');
  if (!apiUrl) {
    throw new Error('Layanan bukti foto backend belum dikonfigurasi.');
  }

  const { data, error: sessionError } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (sessionError || !accessToken) {
    throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
  }

  const response = await fetch(
    `${apiUrl}/api/admin/attendance-photos?limit=${encodeURIComponent(String(limit))}`,
    { headers: { Authorization: 'Bearer'.concat(' ', accessToken) } }
  );
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        throw new Error(`Sesi login tidak valid dan gagal diakhiri: ${signOutError.message}`);
      }
      throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
    }
    const message =
      result && typeof result === 'object' && 'message' in result &&
      typeof result.message === 'string'
        ? result.message
        : `Server bukti foto menolak permintaan (${response.status}).`;
    throw new Error(message);
  }
  if (!Array.isArray(result)) {
    throw new Error('Server mengembalikan daftar bukti foto yang tidak valid.');
  }

  return result.map((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('id' in item) ||
      typeof item.id !== 'string' ||
      !('employee_id' in item) ||
      typeof item.employee_id !== 'string' ||
      !('type' in item) ||
      (item.type !== 'check_in' && item.type !== 'check_out') ||
      !('attendance_date' in item) ||
      typeof item.attendance_date !== 'string' ||
      !('checked_at' in item) ||
      typeof item.checked_at !== 'string' ||
      !('photo_captured_at' in item) ||
      typeof item.photo_captured_at !== 'string' ||
      !('photo_url' in item) ||
      typeof item.photo_url !== 'string' ||
      !('latitude' in item) ||
      (item.latitude !== null && typeof item.latitude !== 'number') ||
      !('longitude' in item) ||
      (item.longitude !== null && typeof item.longitude !== 'number') ||
      !('gps_accuracy_m' in item) ||
      (item.gps_accuracy_m !== null && typeof item.gps_accuracy_m !== 'number') ||
      !('distance_to_office_m' in item) ||
      (item.distance_to_office_m !== null && typeof item.distance_to_office_m !== 'number')
    ) {
      throw new Error('Server mengembalikan metadata bukti foto yang tidak valid.');
    }

    return {
      id: item.id,
      employee_id: item.employee_id,
      type: item.type,
      attendance_date: item.attendance_date,
      checked_at: item.checked_at,
      photo_captured_at: item.photo_captured_at,
      photo_url: item.photo_url,
      latitude: item.latitude,
      longitude: item.longitude,
      gps_accuracy_m: item.gps_accuracy_m,
      distance_to_office_m: item.distance_to_office_m,
    };
  });
}