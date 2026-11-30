import { createClient } from '@supabase/supabase-js';
import type { ApiConfig } from './config.js';
import { ApiError } from './errors.js';

export interface AttendancePhotoStorage {
  verify(accessToken: string, path: string): Promise<void>;
  remove(accessToken: string, path: string): Promise<void>;
  createSignedUrl(accessToken: string, path: string): Promise<string>;
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export function createAttendancePhotoStorage(config: ApiConfig): AttendancePhotoStorage {
  const createUserClient = (accessToken: string) =>
    createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: { Authorization: 'Bearer'.concat(' ', accessToken) },
      },
    });

  return {
    async verify(accessToken, path) {
      const [employeeId, attendanceId, filename, ...extra] = path.split('/');
      if (!employeeId || !attendanceId || !filename || extra.length > 0) {
        throw new ApiError(400, 'invalid_photo_reference', 'Attendance photo reference is invalid.');
      }
      const folder = `${employeeId}/${attendanceId}`;

      const { data, error } = await createUserClient(accessToken)
        .storage
        .from(config.attendancePhotoBucket)
        .list(folder, { search: filename, limit: 2 });
      if (error) {
        throw new ApiError(502, 'photo_verification_failed', 'The uploaded attendance photo could not be verified.');
      }
      const photo = data?.find((item) => item.name === filename);
      if (!photo) {
        throw new ApiError(400, 'photo_not_found', 'The uploaded attendance photo could not be found.');
      }

      const metadata = photo.metadata;
      const contentType =
        metadata && typeof metadata === 'object' && 'mimetype' in metadata
          ? metadata.mimetype
          : null;
      if (contentType !== 'image/jpeg') {
        throw new ApiError(415, 'invalid_photo_format', 'Attendance photos must be valid JPEG images.');
      }
      const rawSize =
        metadata && typeof metadata === 'object' && 'size' in metadata
          ? metadata.size
          : null;
      const size = typeof rawSize === 'number' ? rawSize : Number(rawSize);
      if (!Number.isSafeInteger(size) || size <= 0) {
        throw new ApiError(422, 'invalid_photo_metadata', 'Attendance photo metadata is invalid.');
      }
      if (size > MAX_PHOTO_BYTES) {
        throw new ApiError(413, 'photo_too_large', 'Attendance photo exceeds the 5 MB limit.');
      }
    },
    async remove(accessToken, path) {
      const [employeeId, attendanceId, filename, ...extra] = path.split('/');
      if (!employeeId || !attendanceId || !filename || extra.length > 0) {
        throw new ApiError(400, 'invalid_photo_reference', 'Attendance photo reference is invalid.');
      }
      const folder = `${employeeId}/${attendanceId}`;

      const storage = createUserClient(accessToken).storage.from(config.attendancePhotoBucket);
      const { error } = await storage.remove([path]);
      if (error) {
        throw new ApiError(502, 'photo_cleanup_failed', 'The unrecorded attendance photo could not be removed.');
      }
      const { data, error: listError } = await storage.list(folder, { search: filename, limit: 2 });
      if (listError || data?.some((item) => item.name === filename)) {
        throw new ApiError(502, 'photo_cleanup_failed', 'The unrecorded attendance photo could not be removed.');
      }
    },
    async createSignedUrl(accessToken, path) {
      const { data, error } = await createUserClient(accessToken)
        .storage
        .from(config.attendancePhotoBucket)
        .createSignedUrl(path, 300);
      if (error || !data?.signedUrl) {
        throw new ApiError(502, 'photo_access_failed', 'The attendance photo could not be opened.');
      }
      return data.signedUrl;
    },
  };
}
