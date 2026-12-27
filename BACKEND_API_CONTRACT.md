# GeoPulse Attendance API Contract

The React/Vite client does not contain a Prisma client and does not write official attendance rows directly. When hosted on the same HTTPS Netlify site as the API, it uses the current site origin by default. Set `VITE_ATTENDANCE_API_URL` when the frontend and API are hosted separately or when using local development; the `/api/*` rewrite forwards requests to the Netlify Function. The API must validate every request independently; client-side geofence results are informational only.

All protected endpoints require `Authorization: Bearer <Supabase access token>` and must validate the token with Supabase Auth. Do not expose `DATABASE_URL`, Prisma credentials, or a Supabase `service_role` key to the client.

`GET /api/health` is public and returns only `{ "status": "ok", "service": "geopulse-attendance-api" }`; it does not reveal database or credential state.

## Optional Work Location

`GET /api/work-locations/active`

This endpoint is retained for optional future geofence features. Check-in and
check-out do not call it and do not require an active office.

Success response (`200`):

```json
{
  "id": "work-location-uuid",
  "name": "Office name",
  "address": "Office address",
  "latitude": -6.2,
  "longitude": 106.8,
  "radiusMeters": 100,
  "maxAccuracyMeters": 20,
  "isActive": true
}
```

This endpoint returns `404` when no active work location exists. Its result has
no effect on attendance eligibility.

## Direct Photo Upload

`POST /api/attendance/photo-upload`

Requires a verified bearer token and an active employee. It creates a unique
object path bound to the authenticated employee; it does not upload an image or
return a signed upload credential.

Request:

```json
{ "type": "check_in" }
```

`type` must be `check_in` or `check_out`. The response is:

```json
{ "photo_path": "<employee-uuid>/<random-uuid>/check_in.jpg" }
```

The browser validates the confirmed selfie as JPEG and no larger than 5 MB, then
uploads it directly to the private `attendance-photos` Supabase Storage bucket
using the employee's existing Supabase session and `upsert: false`. Storage RLS
checks the authenticated employee, active employee row, bucket, and object path.
The public anon/publishable key is not privileged; no service-role key is used
by the browser or required by this upload flow.

## Check In / Check Out

`POST /api/attendance/check-in`

`POST /api/attendance/check-out`

Request body is JSON. The image binary must not be sent to this API:

| Field | Value |
|---|---|
| `latitude` | GPS latitude (number) |
| `longitude` | GPS longitude (number) |
| `accuracy` | GPS accuracy in meters (number) |
| `timestamp` | ISO timestamp from the GPS reading |
| `photo_path` | Path returned by `POST /api/attendance/photo-upload` |

Older clients may send `workLocationId`; the API ignores it for attendance and
does not require or save an office association.

Example:

```json
{
  "latitude": -6.2,
  "longitude": 106.8,
  "accuracy": 12,
  "timestamp": "2026-10-19T02:00:00.000Z",
  "photo_path": "<employee-uuid>/<random-uuid>/check_in.jpg"
}
```

The API verifies that the path belongs to the authenticated employee and
attendance type, and that the object exists in the configured private bucket
with JPEG metadata and a size no greater than 5 MB. It never accepts a bucket
name or employee ID from the client. The client timestamp is untrusted and does
not determine official attendance time; the server uses its own clock. The
server also validates the active employee, coordinates, GPS accuracy policy,
attendance rules, duplicate check-in/out, and current attendance state. No office
configuration or geofence membership is required. New attendance rows store the
GPS evidence and leave `office_id`, `distance_to_office_m`, and
`is_within_geofence` null.

The API commits an attendance row only after the direct upload succeeds and is
verified. If submission fails before commit, the API attempts to remove the
unrecorded object with the employee's token. Storage RLS permits deletion only
of that active employee's object when no attendance row references it. The
browser also attempts cleanup after a failed submission; the policy prevents
deleting evidence already referenced by a committed record.

Successful response (`200` or `201`) must include the server-verified row:

```json
{
  "id": "attendance-uuid",
  "employee_id": "employee-uuid",
  "type": "check_in",
  "attendance_date": "2026-10-19",
  "checked_at": "2026-10-19T02:00:04.000Z",
  "latitude": -6.2,
  "longitude": 106.8,
  "gps_accuracy_m": 12,
  "distance_to_office_m": null,
  "is_within_geofence": null,
  "office_id": null,
  "verification_status": "verified",
  "photo_captured_at": "2026-10-19T02:00:04.000Z"
}
```

The client treats the request as successful only when `verification_status` is `verified` and the response contains the recorded GPS and selfie timestamp. All validation failures must return a non-2xx response with a JSON `message`; never return a success-shaped response when the attendance was not approved.

## Admin Attendance Photo Evidence

`GET /api/admin/attendance-photos?limit=50` requires a verified bearer token and
an active employee whose `employees.role` is `admin`. It returns only attendance
records with photo evidence, including the employee ID, check-in/check-out type,
server-recorded photo acceptance timestamp, GPS fields, and a private signed
photo URL that expires after five minutes. The timestamp is generated by the API,
not trusted from the client. The endpoint and Storage RLS policies reject
non-admin access. Employees can access only their own private photo objects.

## Attendance History

`GET /api/attendance/history?limit=30` returns the attendance row shape in descending attendance-date/check time order, plus `photo_url`. The server signs only the authenticated employee's own private photo objects; `photo_url` is `null` when an older attendance row has no photo and otherwise expires after five minutes. The server always derives the employee from the verified token and does not accept an employee ID query parameter. Errors use `{ "error": "stable_code", "message": "Human-readable explanation" }`.

## Local And Mobile Testing

- `localhost` is a secure context for browser geolocation during local development.
- Camera access also requires HTTPS (except localhost) and is requested only after the employee explicitly starts check-in or check-out.
- To test on a phone, expose the development site over HTTPS or use an HTTPS tunnel. Plain HTTP on a LAN IP is not generally a secure context.
- Grant location permission in the browser. A denied permission must be changed in the browser's site settings; the web app cannot open OS settings directly.
- Mobile browsers can pause location updates when the tab is backgrounded or the screen is locked. This web client pauses its watcher while hidden and restarts it when visible.
- A real device test is still needed to verify GPS quality and browser-specific permission behavior.