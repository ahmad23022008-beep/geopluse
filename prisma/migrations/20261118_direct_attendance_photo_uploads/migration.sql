DROP POLICY IF EXISTS geopulse_upload_own_attendance_photos ON storage.objects;
CREATE POLICY geopulse_upload_own_attendance_photos
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'attendance-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(check_in|check_out)\.jpg$'
    AND EXISTS (
      SELECT 1
      FROM public.employees AS current_employee
      WHERE current_employee.id = auth.uid()
        AND current_employee.is_active = true
    )
  );

DROP POLICY IF EXISTS geopulse_read_own_or_admin_attendance_photos ON storage.objects;
CREATE POLICY geopulse_read_own_or_admin_attendance_photos
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'attendance-photos'
    AND (
      EXISTS (
        SELECT 1
        FROM public.employees AS current_employee
        WHERE current_employee.id = auth.uid()
          AND current_employee.is_active = true
          AND (storage.foldername(name))[1] = current_employee.id::text
      )
      OR EXISTS (
        SELECT 1
        FROM public.employees AS current_employee
        WHERE current_employee.id = auth.uid()
          AND current_employee.role = 'admin'
          AND current_employee.is_active = true
      )
    )
  );

DROP POLICY IF EXISTS geopulse_delete_unrecorded_own_attendance_photos ON storage.objects;
CREATE POLICY geopulse_delete_unrecorded_own_attendance_photos
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'attendance-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND EXISTS (
      SELECT 1
      FROM public.employees AS current_employee
      WHERE current_employee.id = auth.uid()
        AND current_employee.is_active = true
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.attendance AS recorded_attendance
      WHERE recorded_attendance.photo_path = storage.objects.name
    )
  );
