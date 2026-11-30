import assert from 'node:assert/strict';
import test from 'node:test';

import {
  attendanceDateInJakarta,
  getJpegValidationError,
  MAX_ATTENDANCE_PHOTO_BYTES,
} from './attendanceValidation';

test('allows a valid JPEG at exactly 5 MB', () => {
  assert.equal(getJpegValidationError(MAX_ATTENDANCE_PHOTO_BYTES, new Uint8Array([0xff, 0xd8, 0xff])), null);
});

test('rejects empty, oversized, and non-JPEG photos', () => {
  const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff]);
  assert.notEqual(getJpegValidationError(0, jpegHeader), null);
  assert.notEqual(getJpegValidationError(MAX_ATTENDANCE_PHOTO_BYTES + 1, jpegHeader), null);
  assert.notEqual(getJpegValidationError(100, new Uint8Array([0x89, 0x50, 0x4e])), null);
});

test('uses the Jakarta date when the UTC date has not advanced yet', () => {
  assert.equal(attendanceDateInJakarta(new Date('2026-11-30T18:00:00.000Z')), '2026-12-01');
});
