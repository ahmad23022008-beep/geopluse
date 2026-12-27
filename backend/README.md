# GeoPulse Attendance API

This is the Express/TypeScript API used by both the standalone Node server and the Netlify Function. It uses the existing Prisma schema at `../prisma/schema.prisma`; it does not create a database or run database migrations.

## Setup

From this directory:

```powershell
npm install
Copy-Item .env.example .env
```

Edit `backend/.env` with server-only PostgreSQL connection strings and the Supabase project URL/anon key. Keep `.env` out of source control. Never put database connection strings or a Supabase service-role key in frontend `VITE_*` variables.

Generate the Prisma client and validate the schema without changing the database:

```powershell
npm run prisma:generate
npx prisma validate --schema ../prisma/schema.prisma
```

Selfie attendance requires the additive SQL migrations at `../prisma/migrations/20261111_add_attendance_photos/migration.sql` and `../prisma/migrations/20261118_direct_attendance_photo_uploads/migration.sql`. Review them against the live policies, then apply them through the database administrator's normal migration process before deploying the client/API changes. The first migration adds nullable evidence fields, creates the private JPEG-only Storage bucket, and adds photo read/upload policies. The second tightens Storage policies to active employees and permits deletion only of unrecorded photos owned by the caller. Neither migration changes the Prisma database architecture or makes the bucket public. Verify that `employees.role` uses the `admin` value and employees can read their own employee row before applying either migration.

The optional default office is configured by `../prisma/migrations/20261116_set_default_office_location/migration.sql`. Apply it only if the optional work-location endpoint or future geofence features need it. Employee attendance does not read office configuration and is not restricted by an office radius.

Do not use the Supabase `postgres` owner/superuser as the runtime `DATABASE_URL` account. Protected reads and writes use an explicit transaction, `SET LOCAL ROLE authenticated`, and transaction-local Supabase JWT claims derived only from the verified bearer token. The runtime login role must be a dedicated non-superuser with `NOBYPASSRLS` and membership in `authenticated` so it can set that role; `NOINHERIT` prevents automatic inheritance of those privileges. The credential is still powerful because its holder can explicitly `SET ROLE authenticated` and set claims, so store it only in the API secret manager and restrict network access. It needs no employee `UPDATE` grant: an advisory transaction lock serializes attendance sequence changes.

Before production, inspect the actual project's role attributes, membership, table grants, and `pg_policies`. Confirm `authenticated` is not `BYPASSRLS`, `auth.uid()` returns the verified user inside the transaction, and employee/attendance policies are scoped to that identity. Office read policy is needed only for the optional work-location endpoint. The Prisma schema only marks some models as having RLS; it does not contain the live RLS policies. Do not disable RLS or grant database-owner privileges to make a failing policy work. If you decide the API must bypass RLS instead, that requires an explicit security review and a separate restricted service role; this implementation does not use a service-role key or bypass role.

The following are read-only inspection queries for an administrator to run against a staging project before changing privileges:

```sql
SELECT rolname, rolsuper, rolinherit, rolbypassrls
FROM pg_roles
WHERE rolname IN ('geopulse_api', 'authenticated', 'anon');

SELECT parent.rolname AS granted_role, member.rolname AS member_role
FROM pg_auth_members membership
JOIN pg_roles parent ON parent.oid = membership.roleid
JOIN pg_roles member ON member.oid = membership.member
WHERE parent.rolname = 'authenticated' AND member.rolname = 'geopulse_api';

SELECT grantee, table_schema, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
	AND table_name IN ('employees', 'offices', 'attendance')
	AND grantee IN ('authenticated', 'geopulse_api')
ORDER BY table_name, grantee, privilege_type;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
	AND tablename IN ('employees', 'offices', 'attendance');

SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
	AND relname IN ('employees', 'offices', 'attendance');
```

After a DBA confirms the role membership and grants on **staging**, verify identity context in a rollback-only read transaction using a test user's UUID:

```sql
BEGIN READ ONLY;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"<staging-user-uuid>","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '<staging-user-uuid>', true);
SELECT session_user, current_user, auth.uid(), auth.role();
ROLLBACK;
```

The expected `current_user`/`auth.role()` are `authenticated`, and `auth.uid()` must equal only the staging user's UUID. Then run policy-scoped `SELECT` checks for that test employee and attendance; checking active offices is relevant only when using the optional work-location endpoint. This check does not prove that every production policy is correct; inspect each returned policy definition before deployment.

The proposed role setup below is **not executed by this project** and must be reviewed/applied by a database administrator in staging first. Set the password through a secure console/secret manager, never in source control:

```sql
CREATE ROLE geopulse_api LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
	NOREPLICATION NOBYPASSRLS;
GRANT authenticated TO geopulse_api;
```

Review `CONNECT` and existing grants before adding any more. Membership only permits the API login to `SET ROLE authenticated`; the effective row access must still be restricted by the existing policies. The API maps the Supabase user UUID to `public.employees.id`, checks the active employee and attendance business rules, and scopes history queries to that employee.

## Commands

```powershell
npm run dev
npm run typecheck
npm test
npm run build
npm start
```

The frontend origins allowed by CORS are configured in `FRONTEND_ORIGIN` as a comma-separated list (for example, the exact `https://<site>.netlify.app` origin in production). The API must itself be hosted with HTTPS in production. Configure `TRUST_PROXY_HOPS` to the exact number of trusted proxies used by your hosting provider (leave at 0 when directly exposed); do not set Express `trust proxy` to `true` indiscriminately. PostgreSQL URL examples require TLS with `sslmode=require`. The optional `GET /api/work-locations/active` endpoint requires exactly one active `offices` row. `MAX_GPS_ACCURACY_METERS` defaults to 20 and is independent of office location. Official attendance time/date are derived from backend server time in `ATTENDANCE_TIME_ZONE` (defaults to `Asia/Jakarta`). `ATTENDANCE_PHOTO_BUCKET` must be exactly `attendance-photos`; the bucket must be private and limited to 5 MB JPEG files as configured by the migration. The existing Supabase URL and anon key are used with each verified employee token; no service-role key or public photo URL is used.

## Endpoints

- `GET /api/health`: public health response.
- `GET /api/work-locations/active`: optional authenticated active office and accuracy threshold.
- `POST /api/attendance/check-in`: authenticated, server-validated check-in.
- `POST /api/attendance/check-out`: authenticated, server-validated check-out after a same-day check-in.
- `GET /api/attendance/history`: authenticated attendance history for the caller only.
- `GET /api/admin/attendance-photos`: admin-only attendance photo evidence with five-minute signed URLs.

Attendance writes run in an authenticated transaction that sets the verified Supabase identity for RLS and acquires a PostgreSQL transaction advisory lock keyed by the authenticated user before checking sequence/duplicates. The existing unique constraint on employee/date/type remains the final duplicate guard. The API uses no client-supplied employee ID, distance, or geofence result. A selfie must be present and successfully uploaded before the attendance row is created; `photo_captured_at` is generated by the server when accepting the uploaded photo. The in-memory concurrency unit test checks application behavior only; staging PostgreSQL integration is still required to verify real advisory locks, RLS policies, private Storage access, and constraints.

Attendance history includes a short-lived signed URL for each of the caller's own stored selfie photos; older rows without photo evidence return `photo_url: null`. The photo bucket remains private.

## Netlify Functions Deployment

The repository-root `netlify.toml` builds the existing Vite frontend to `dist`
and the backend to `backend/dist`, then deploys the function in
`backend/netlify/functions`. The function imports the module-scoped Prisma and
Supabase clients from the backend build and adapts the existing `createApp()`
with `serverless-http`. It does not call `app.listen()`. The standalone
`src/server.ts` and `npm start` remain available for other Node hosts.

Netlify build settings:

- Base directory: repository root.
- Build command: provided by `netlify.toml`; it installs backend dependencies,
  builds/generates Prisma, prunes backend development/optional/peer tooling,
  then runs the existing frontend build.
- Publish directory: `dist`.
- Functions directory: `backend/netlify/functions`.
- Node runtime: Node 22; the Prisma generator includes the
  `rhel-openssl-3.0.x` query engine target.
- The backend build verifies and stages that generated Linux query engine at
  `backend/netlify`, the runtime search location used by the bundled function;
  `included_files` packages that exact file.
- The `/api/*` rewrite forwards to the catch-all `api` function while retaining
  the `/api` route prefix expected by Express. The adapter strips the function
  invocation prefix; public URLs and response shapes remain unchanged.
- The Netlify adapter uses the platform client-IP value for the request socket,
  removes untrusted `X-Forwarded-For`, and disables Express proxy trust for
  function requests. `TRUST_PROXY_HOPS` applies only to standalone hosting.
- Function logs report whether `DATABASE_URL` is configured and its host/port,
  without logging credentials or the full URL. Prisma failures are logged with
  sanitized error details; the handler does not issue extra database probes
  after a failure.
- For Supabase's shared transaction pooler (`*.pooler.supabase.com:6543`), the
  Netlify Prisma client enforces `pgbouncer=true`, `connection_limit=1`, and
  `connect_timeout=15` and `sslmode=require` to disable prepared statements,
  cap per-instance connections, allow more time for connection establishment,
  and require TLS. Explicit strict TLS modes are preserved. `DIRECT_URL` remains
  reserved for Prisma CLI operations.

Set function-scoped variables through the Netlify UI, CLI, or API (not in
`netlify.toml`):

| Variable | Use |
|---|---|
| `FRONTEND_ORIGIN` | Required exact frontend origin(s), comma-separated when needed. |
| `DATABASE_URL` | Required runtime PostgreSQL connection for the existing RLS-aware Prisma access; use the approved pooled connection. |
| `DIRECT_URL` | Required by the existing backend configuration and Prisma schema. |
| `SUPABASE_URL` | Required project URL for server-side Auth verification and private Storage operations. |
| `SUPABASE_ANON_KEY` | Required public anon/publishable key; requests use the caller's verified access token and Storage RLS. |
| `NODE_ENV` | Set to `production` for deployed error handling. |
| `TRUST_PROXY_HOPS` | Set only to the number of trusted proxies if the Express IP handling requires it. |
| `ATTENDANCE_PHOTO_BUCKET` | Existing config defaults to `attendance-photos`; any supplied value must remain exactly that literal. |
| `MAX_GPS_ACCURACY_METERS` | Optional; defaults to `20`. |
| `ATTENDANCE_TIME_ZONE` | Optional; defaults to `Asia/Jakarta`. |

`PORT` remains for standalone hosting and is unused by Netlify Functions. No
Supabase service-role or other privileged Storage credential is required for
direct employee uploads. Never put `DATABASE_URL`, `DIRECT_URL`, or any
service-role credential in a `VITE_*` variable. The public anon key may be used
in the frontend as `VITE_SUPABASE_ANON_KEY`.

Frontend build variables:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_ATTENDANCE_API_URL` is optional when the frontend and API share the
  same HTTPS Netlify site; the frontend then uses its current origin. Set it
  to the API origin (without an `/api` suffix) for local development or when
  the frontend and API are hosted separately, then rebuild the frontend.

Before deploying, review and apply the two Storage/photo migrations above in the
target Supabase project. Confirm the bucket is private, has a 5 MB limit and
JPEG MIME restriction, RLS is enabled, and the policies permit only active
employees to upload/read their own permitted paths, active admins to read
evidence, and owners to delete only unreferenced uploads. Verify employee-row
RLS and the actual `authenticated` role setup as described earlier in this
README. These project-level checks cannot be completed by a local build.

Netlify Function requests contain only JSON photo metadata and a Storage path.
The browser validates the 5 MB JPEG, obtains a server-issued employee path,
uploads with its existing authenticated session and `upsert: false`, then
submits GPS and path metadata. The API verifies Storage metadata and path before
writing attendance. Admin and employee evidence viewing continues to use
five-minute signed URLs. The bucket remains private.

Deploy from the repository root using the linked Netlify site (`netlify deploy`
or the site's Git-based deploy). After deployment, smoke-test `/api/health`,
authenticated upload-intent, direct upload, check-in/check-out, history, and
admin evidence with a dedicated staging employee. Do not claim live Storage or
RLS validation based only on these local tests.

## Standalone Node Deployment

For other hosting providers, use Node 20.19+ or 22+:

- Build command: `npm ci && npm run build && npm prune --omit=dev --omit=optional`
- Start command: `npm start`
- Health check path: `/api/health`
- Environment variables from `.env.example` in the host's secret/configuration UI.

The build runs `prisma generate` from the shared schema; it does not connect to
the database or run migrations. Keep `backend/generated/prisma` available to the
server artifact. Set `FRONTEND_ORIGIN` to exact production origins, not `*`.

## Staging Integration Test

No production Supabase credentials are needed for unit tests. For a real integration test, use an isolated **staging Supabase project** and a dedicated active test employee whose UUID matches a Supabase Auth user. Do not test by inserting attendance for a real employee or by deleting attendance rows afterward. Ensure existing RLS policies allow the `authenticated` identity to read its employee and insert/read only its own attendance. An active office is not required for attendance. Verify role attributes/membership/policies with the read-only queries above before starting the API.

Configure staging variables in `backend/.env` locally or in the API host's secret manager, then run `npm run prisma:generate`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run dev`. Obtain a short-lived access token for the dedicated staging test account locally; do not paste it into chat or commit it. For each attendance request, call `POST /api/attendance/photo-upload`, upload the JPEG directly to the returned private Storage path, then call `POST /api/attendance/check-in` or `check-out` with GPS and `photo_path` JSON metadata. Verify the response is `verified`, GPS evidence is stored, the private object is associated with that row, and history/admin viewing returns short-lived signed URLs. These calls create staging attendance records and are intentionally not automatically cleaned up. Live RLS, private Storage, signed-URL expiry, and serverless connection behavior require staging verification.