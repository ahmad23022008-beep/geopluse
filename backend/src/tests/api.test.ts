import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import test from 'node:test';
import type { PrismaClient } from '../../generated/prisma/index.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../app.js';
import { loadConfig, type ApiConfig } from '../config.js';
import {
  getDatabaseTarget,
  getNetlifyDatabaseUrl,
  runPrismaConnectivityProbes,
  sanitizePrismaError,
  type PrismaProbeClient,
  type PrismaProbeTransaction,
} from '../dbDiagnostics.js';
import { ApiError } from '../errors.js';
import { createNetlifyHandler } from '../netlifyAdapter.js';

const employeeId = '00000000-0000-4000-8000-000000000001';
const otherEmployeeId = '00000000-0000-4000-8000-000000000002';
const officeId = '00000000-0000-4000-8000-000000000010';

function makeJwt(subject: string, tokenId: string, expiresAt = Math.floor(Date.now() / 1000) + 3600): string {
  const claims = Buffer.from(JSON.stringify({
    sub: subject,
    role: 'authenticated',
    aud: 'authenticated',
    exp: expiresAt,
    jti: tokenId,
    app_metadata: { provider: 'email' },
    user_metadata: {},
  })).toString('base64url');
  return `header.${claims}.signature`;
}

const testTokens = {
  valid: makeJwt(employeeId, 'valid'),
  other: makeJwt(otherEmployeeId, 'other'),
  expired: makeJwt(employeeId, 'expired', Math.floor(Date.now() / 1000) - 3600),
  authUnavailable: makeJwt(employeeId, 'auth-unavailable'),
  subjectMismatch: makeJwt(otherEmployeeId, 'subject-mismatch'),
};
const testTokenAliases: Record<string, string> = {
  'valid-token': testTokens.valid,
  'other-token': testTokens.other,
  'expired-token': testTokens.expired,
  'auth-unavailable-token': testTokens.authUnavailable,
  'subject-mismatch-token': testTokens.subjectMismatch,
};

test('database diagnostics expose only a configured PostgreSQL host and port', () => {
  assert.deepEqual(getDatabaseTarget({
    DATABASE_URL: 'postgresql://role.projectref@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=require&pgbouncer=false&connect_timeout=8&connection_limit=1&pool_timeout=10',
    SUPABASE_URL: 'https://projectref.supabase.co',
  }), {
    configured: true,
    host: 'aws-0-region.pooler.supabase.com',
    port: 6543,
    pgbouncerEnabled: true,
    usernameConfigured: true,
    passwordConfigured: false,
    credentialsEncodingValid: null,
    poolerUsernameMatchesProject: true,
    tlsMode: 'require',
    connectTimeoutSeconds: 8,
    connectionLimit: 1,
    poolTimeoutSeconds: 10,
  });
  assert.deepEqual(getDatabaseTarget({}), {
    configured: false,
    host: null,
    port: null,
    pgbouncerEnabled: false,
    usernameConfigured: false,
    passwordConfigured: false,
    credentialsEncodingValid: null,
    poolerUsernameMatchesProject: null,
    tlsMode: 'unknown',
    connectTimeoutSeconds: null,
    connectionLimit: null,
    poolTimeoutSeconds: null,
  });
  assert.deepEqual(getDatabaseTarget({ DATABASE_URL: 'not a URL' }), {
    configured: true,
    host: null,
    port: null,
    pgbouncerEnabled: false,
    usernameConfigured: false,
    passwordConfigured: false,
    credentialsEncodingValid: null,
    poolerUsernameMatchesProject: null,
    tlsMode: 'unknown',
    connectTimeoutSeconds: null,
    connectionLimit: null,
    poolTimeoutSeconds: null,
  });

  const poolerUrl = new URL(getNetlifyDatabaseUrl(
    'postgresql://aws-0-region.pooler.supabase.com:6543/postgres?sslmode=prefer&pgbouncer=false&connection_limit=8'
  ));
  assert.equal(poolerUrl.searchParams.get('pgbouncer'), 'true');
  assert.equal(poolerUrl.searchParams.get('sslmode'), 'require');
  assert.equal(poolerUrl.searchParams.get('connection_limit'), '1');

  const directUrl = getNetlifyDatabaseUrl('postgresql://db.example.com:5432/postgres');
  assert.equal(new URL(directUrl).searchParams.has('pgbouncer'), false);
  assert.equal(new URL(directUrl).searchParams.has('connection_limit'), false);

  const strictTlsUrl = new URL(getNetlifyDatabaseUrl(
    'postgresql://aws-0-region.pooler.supabase.com:6543/postgres?sslmode=verify-full'
  ));
  assert.equal(strictTlsUrl.searchParams.get('sslmode'), 'verify-full');

  const duplicateParamsUrl = new URL(getNetlifyDatabaseUrl(
    'postgresql://aws-0-region.pooler.supabase.com:6543/postgres?sslmode=disable&sslmode=verify-full&pgbouncer=false&pgbouncer=false&connection_limit=8&connection_limit=4&application_name=geopulse'
  ));
  assert.deepEqual(duplicateParamsUrl.searchParams.getAll('sslmode'), ['verify-full']);
  assert.deepEqual(duplicateParamsUrl.searchParams.getAll('pgbouncer'), ['true']);
  assert.deepEqual(duplicateParamsUrl.searchParams.getAll('connection_limit'), ['1']);
  assert.equal(duplicateParamsUrl.searchParams.get('application_name'), 'geopulse');
});

test('Prisma diagnostic probes distinguish connect, query, and transaction stages', async () => {
  const calls: string[] = [];
  const transaction = {
    async $queryRaw<T>() {
      calls.push('transaction_select_1');
      return [] as T;
    },
  };
  const prisma: PrismaProbeClient = {
    async $connect() {
      calls.push('connect');
    },
    async $queryRaw<T>() {
      calls.push('select_1');
      return [] as T;
    },
    async $transaction<T>(
      operation: (transaction: PrismaProbeTransaction) => Promise<T>,
      options: { maxWait: number; timeout: number }
    ) {
      assert.deepEqual(options, { maxWait: 3000, timeout: 3000 });
      calls.push('transaction_start');
      return operation(transaction);
    },
  };

  const results = await runPrismaConnectivityProbes(prisma);

  assert.deepEqual(results.map(({ stage, result }) => [stage, result]), [
    ['prisma_connect', 'passed'],
    ['select_1', 'passed'],
    ['interactive_transaction_select_1', 'passed'],
  ]);
  assert.deepEqual(calls, ['connect', 'select_1', 'transaction_start', 'transaction_select_1']);
});

test('Prisma diagnostic probes stop after a failed standalone SELECT', async () => {
  const calls: string[] = [];
  const prisma: PrismaProbeClient = {
    async $connect() {
      calls.push('connect');
    },
    async $queryRaw<T>() {
      calls.push('select_1');
      throw new Error('test query failure');
    },
    async $transaction<T>() {
      calls.push('transaction_start');
      throw new Error('transaction probe should not run');
    },
  };

  const results = await runPrismaConnectivityProbes(prisma);

  assert.deepEqual(results.map(({ stage, result }) => [stage, result]), [
    ['prisma_connect', 'passed'],
    ['select_1', 'failed'],
  ]);
  assert.deepEqual(calls, ['connect', 'select_1']);
});

test('Prisma diagnostics redact connection URLs and bearer tokens from errors', () => {
  const token = 'sample-token-value';
  const error = new Error(
    `Connection failed for postgresql://db.example.com/postgres; Bearer ${token}`
  );
  error.name = 'PrismaClientInitializationError';

  const details = sanitizePrismaError(error);

  assert.equal(details.name, 'PrismaClientInitializationError');
  assert.doesNotMatch(JSON.stringify(details), /sample-token-value|postgresql:\/\//);
  assert.match(details.message, /\[redacted database URL\]/);
  assert.match(details.message, /Bearer \[redacted token\]/);
});

interface StoredAttendance {
  id: string;
  employee_id: string;
  type: 'check_in' | 'check_out';
  attendance_date: Date;
  checked_at: Date;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy_m: number | null;
  distance_to_office_m: number | null;
  is_within_geofence: boolean | null;
  office_id: string | null;
  verification_status: 'verified' | 'rejected' | 'pending';
  address_label: string | null;
  note: string | null;
  photo_path: string | null;
  photo_captured_at: Date | null;
  created_at: Date;
}

function sameDate(left: Date, right: Date): boolean {
  return left.toISOString().slice(0, 10) === right.toISOString().slice(0, 10);
}

class MemoryPrisma {
  employees = new Map<string, { id: string; is_active: boolean; role: string }>();
  offices = new Map<string, {
    id: string;
    name: string;
    address: string | null;
    latitude: number;
    longitude: number;
    radius_m: number;
    is_active: boolean;
    created_at: Date;
  }>();
  records: StoredAttendance[] = [];
  photoObjects = new Set<string>();
  photoMetadata = new Map<string, { contentType: string; size: number }>();
  failPhotoVerification = false;
  failAttendanceCreate = false;
  roleSetupCount = 0;
  jwtClaimSetupCount = 0;
  failAttendanceReads = false;
  private transactionTail: Promise<void> = Promise.resolve();
  readonly client: object;

  constructor() {
    this.client = {
      employees: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          this.employees.get(where.id) ?? null,
      },
      offices: {
        findMany: async ({ where }: { where: { is_active: boolean } }) =>
          [...this.offices.values()].filter((office) => office.is_active === where.is_active),
        findUnique: async ({ where }: { where: { id: string } }) =>
          this.offices.get(where.id) ?? null,
      },
      attendance: {
        findMany: async ({ where, orderBy, take }: {
          where: {
            employee_id?: string;
            attendance_date?: Date | { lt: Date };
            type?: string;
            photo_path?: { not: null } | string;
          };
          orderBy?: Array<Record<string, string>>;
          take?: number;
        }) => {
          if (this.failAttendanceReads) throw new Error('private database connection detail');
          let rows = this.records.filter((row) => {
            if (where.employee_id && row.employee_id !== where.employee_id) return false;
            if (where.type && row.type !== where.type) return false;
            if (where.photo_path && typeof where.photo_path === 'string' && row.photo_path !== where.photo_path) return false;
            if (where.photo_path && typeof where.photo_path !== 'string' && row.photo_path === null) return false;
            if (where.attendance_date instanceof Date && !sameDate(row.attendance_date, where.attendance_date)) return false;
            if (
              where.attendance_date && !(where.attendance_date instanceof Date) &&
              row.attendance_date >= where.attendance_date.lt
            ) return false;
            return true;
          });
          if (orderBy?.[0]?.attendance_date === 'desc') {
            rows = [...rows].sort((left, right) => right.attendance_date.getTime() - left.attendance_date.getTime());
          }
          if (orderBy?.[0]?.checked_at === 'desc') {
            rows = [...rows].sort((left, right) => right.checked_at.getTime() - left.checked_at.getTime());
          }
          if (take !== undefined) rows = rows.slice(0, take);
          return rows;
        },
        findFirst: async ({ where, orderBy }: {
          where: {
            employee_id?: string;
            attendance_date?: Date | { lt: Date };
            type?: string;
            photo_path?: string;
          };
          orderBy?: { attendance_date?: string };
        }) => {
          let rows = this.records.filter((row) => {
            if (where.employee_id && row.employee_id !== where.employee_id) return false;
            if (where.type && row.type !== where.type) return false;
            if (where.photo_path && row.photo_path !== where.photo_path) return false;
            if (where.attendance_date instanceof Date && !sameDate(row.attendance_date, where.attendance_date)) return false;
            if (
              where.attendance_date && !(where.attendance_date instanceof Date) &&
              row.attendance_date >= where.attendance_date.lt
            ) return false;
            return true;
          });
          if (orderBy?.attendance_date === 'desc') {
            rows = [...rows].sort((left, right) => right.attendance_date.getTime() - left.attendance_date.getTime());
          }
          return rows[0] ?? null;
        },
        create: async ({ data }: { data: Omit<StoredAttendance, 'created_at' | 'address_label' | 'note'> }) => {
          if (this.failAttendanceCreate) throw new Error('private database connection detail');
          const row: StoredAttendance = {
            ...data,
            address_label: null,
            note: null,
            created_at: new Date(),
          };
          this.records.push(row);
          return row;
        },
      },
      $executeRawUnsafe: async (query: string) => {
        if (query === 'SET LOCAL ROLE authenticated') this.roleSetupCount += 1;
        return 0;
      },
      $queryRaw: async (query: { sql?: string }) => {
        if (query.sql?.includes("set_config('request.jwt.claims'")) this.jwtClaimSetupCount += 1;
        return [null];
      },
      $transaction: async (callback: (transaction: object) => Promise<unknown>) =>
        this.withTransaction(callback),
    };
  }

  private async withTransaction<T>(callback: (transaction: object) => Promise<T>): Promise<T> {
    const previous = this.transactionTail;
    let release!: () => void;
    this.transactionTail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    const recordsBeforeTransaction = structuredClone(this.records);
    try {
      return await callback(this.client);
    } catch (error) {
      this.records = recordsBeforeTransaction;
      throw error;
    } finally {
      release();
    }
  }
}

const config: ApiConfig = {
  nodeEnv: 'test',
  port: 0,
  trustProxyHops: 0,
  frontendOrigins: ['http://localhost:5173'],
  maxGpsAccuracyMeters: 20,
  attendanceTimeZone: 'Asia/Jakarta',
  attendancePhotoBucket: 'attendance-photos',
  supabaseUrl: 'https://project.supabase.co',
  supabaseAnonKey: 'test-public-key',
};

const validPayload = {
  latitude: 0,
  longitude: 0,
  accuracy: 10,
  timestamp: '2020-01-01T00:00:00.000Z',
};

async function withApi(
  run: (baseUrl: string, database: MemoryPrisma) => Promise<void>,
  options: {
    activeEmployee?: boolean;
    activeOffice?: boolean;
    nodeEnv?: ApiConfig['nodeEnv'];
    employeeRole?: string;
  } = {}
) {
  const database = new MemoryPrisma();
  if (options.activeEmployee !== false) {
    database.employees.set(employeeId, {
      id: employeeId,
      is_active: true,
      role: options.employeeRole ?? 'employee',
    });
  }
  if (options.activeOffice !== false) {
    database.offices.set(officeId, {
      id: officeId,
      name: 'Test Office',
      address: null,
      latitude: 0,
      longitude: 0,
      radius_m: 100,
      is_active: true,
      created_at: new Date('2025-01-01T00:00:00.000Z'),
    });
  }

  const supabase = {
    auth: {
      getUser: async (token: string) => {
        if (token === testTokens.valid) return { data: { user: { id: employeeId } }, error: null };
        if (token === testTokens.other) return { data: { user: { id: otherEmployeeId } }, error: null };
        if (token === testTokens.subjectMismatch) return { data: { user: { id: employeeId } }, error: null };
        if (token === testTokens.authUnavailable) {
          return { data: { user: null }, error: Object.assign(new Error('private auth detail'), { status: 503 }) };
        }
        return {
          data: { user: null },
          error: Object.assign(new Error(token === testTokens.expired ? 'expired token' : 'invalid token'), { status: 401 }),
        };
      },
    },
  } as unknown as SupabaseClient;

  const app = createApp({
    prisma: database.client as PrismaClient,
    supabase,
    config: { ...config, nodeEnv: options.nodeEnv ?? config.nodeEnv },
    photoStorage: {
      verify: async (_accessToken, path) => {
        database.photoObjects.add(path);
        if (database.failPhotoVerification) {
          throw new ApiError(502, 'photo_verification_failed', 'The uploaded attendance photo could not be verified.');
        }
        const metadata = database.photoMetadata.get(path) ?? { contentType: 'image/jpeg', size: 1024 };
        if (metadata.contentType !== 'image/jpeg') {
          throw new ApiError(415, 'invalid_photo_format', 'Attendance photos must be valid JPEG images.');
        }
        if (metadata.size > 5 * 1024 * 1024) {
          throw new ApiError(413, 'photo_too_large', 'Attendance photo exceeds the 5 MB limit.');
        }
        if (!Number.isSafeInteger(metadata.size) || metadata.size <= 0) {
          throw new ApiError(422, 'invalid_photo_metadata', 'Attendance photo metadata is invalid.');
        }
      },
      remove: async (_accessToken, path) => {
        if (database.records.some((row) => row.photo_path === path)) {
          throw new Error('Referenced attendance photos cannot be removed.');
        }
        database.photoObjects.delete(path);
      },
      createSignedUrl: async (_accessToken, path) => {
        if (!database.photoObjects.has(path)) throw new Error('Photo object not found.');
        return `https://private.example/${encodeURIComponent(path)}?signed=temporary`;
      },
    },
  });
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl, database);
  } finally {
    await new Promise<void>((resolve, reject) => {
      (server as Server).close((error) => error ? reject(error) : resolve());
    });
  }
}

async function callApi(
  baseUrl: string,
  path: string,
  options: { token?: string; method?: string; body?: unknown; photo?: boolean; photoPath?: string } = {}
) {
  const headers = new Headers();
  if (options.token) {
    headers.set('Authorization', `Bearer ${testTokenAliases[options.token] ?? options.token}`);
  }
  let body: BodyInit | undefined;
  if (options.body !== undefined && path.startsWith('/api/attendance/check-')) {
    const data = options.body && typeof options.body === 'object'
      ? { ...options.body as Record<string, unknown> }
      : {};
    if (options.photo !== false && !('photo_path' in data)) {
      const ownerId = options.token === 'other-token' ? otherEmployeeId : employeeId;
      const type = path.endsWith('/check-out') ? 'check_out' : 'check_in';
      data.photo_path = options.photoPath ?? `${ownerId}/${randomUUID()}/${type}.jpg`;
    }
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(data);
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body,
  });
}

test('health is public and does not expose configuration', async () => {
  await withApi(async (baseUrl) => {
    const response = await callApi(baseUrl, '/api/health');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'geopulse-attendance-api' });
  });
});

test('Netlify adapter initializes the Express API without starting a listener', async () => {
  const database = new MemoryPrisma();
  const handler = createNetlifyHandler({
    prisma: database.client as PrismaClient,
    supabase: { auth: { getUser: async () => ({ data: { user: null }, error: null }) } } as unknown as SupabaseClient,
    config,
    photoStorage: {
      verify: async () => undefined,
      remove: async () => undefined,
      createSignedUrl: async () => 'https://private.example/signed',
    },
  });
  const result = await handler({
    httpMethod: 'GET',
    path: '/api/health',
    requestContext: { identity: { sourceIp: '127.0.0.1' } },
    headers: {},
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    body: null,
    isBase64Encoded: false,
  }, {});
  const response = result as { statusCode: number; body: string };
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), {
    status: 'ok',
    service: 'geopulse-attendance-api',
  });

  const historyResult = await handler({
    httpMethod: 'GET',
    path: '/.netlify/functions/api/api/attendance/history',
    requestContext: { identity: { sourceIp: '127.0.0.1' } },
    headers: {},
    queryStringParameters: { limit: '100' },
    multiValueQueryStringParameters: null,
    body: null,
    isBase64Encoded: false,
  }, {});
  assert.equal((historyResult as { statusCode: number }).statusCode, 401);
});

test('Netlify adapter uses the platform client IP and ignores forwarded-for input', async () => {
  const database = new MemoryPrisma();
  const handler = createNetlifyHandler({
    prisma: database.client as PrismaClient,
    supabase: { auth: { getUser: async () => ({ data: { user: null }, error: null }) } } as unknown as SupabaseClient,
    config: { ...config, trustProxyHops: 3 },
    photoStorage: {
      verify: async () => undefined,
      remove: async () => undefined,
      createSignedUrl: async () => 'https://private.example/signed',
    },
  });
  const makeEvent = (ip: string, forwardedFor: string) => ({
    httpMethod: 'GET',
    path: '/api/health',
    requestContext: {},
    headers: {
      'x-nf-client-connection-ip': ip,
      'x-forwarded-for': forwardedFor,
    },
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    body: null,
    isBase64Encoded: false,
  });

  for (let request = 0; request < 120; request += 1) {
    const response = await handler(makeEvent('203.0.113.10', `198.51.100.${request + 1}`), {});
    assert.equal((response as { statusCode: number }).statusCode, 200);
  }
  const limited = await handler(makeEvent('203.0.113.10', '198.51.100.250'), {});
  assert.equal((limited as { statusCode: number }).statusCode, 429);

  const otherClient = await handler(makeEvent('203.0.113.11', '198.51.100.250'), {});
  assert.equal((otherClient as { statusCode: number }).statusCode, 200);

  const missingIp = await handler({
    ...makeEvent('invalid', '198.51.100.250'),
    headers: { 'x-forwarded-for': '198.51.100.250' },
  }, {});
  assert.equal((missingIp as { statusCode: number }).statusCode, 503);
});

test('missing and invalid bearer tokens are rejected', async () => {
  await withApi(async (baseUrl) => {
    const protectedRoutes = [
      { path: '/api/work-locations/active' },
      { path: '/api/attendance/history' },
      { path: '/api/admin/attendance-photos' },
      { path: '/api/attendance/photo-upload', method: 'POST' },
      { path: '/api/attendance/check-in', method: 'POST' },
      { path: '/api/attendance/check-out', method: 'POST' },
    ];
    for (const route of protectedRoutes) {
      assert.equal((await callApi(baseUrl, route.path, { method: route.method })).status, 401);
      assert.equal((await callApi(baseUrl, route.path, { method: route.method, token: 'malformed token' })).status, 401);
      assert.equal((await callApi(baseUrl, route.path, { method: route.method, token: 'bad-token' })).status, 401);
      assert.equal((await callApi(baseUrl, route.path, { method: route.method, token: 'expired-token' })).status, 401);
      assert.equal((await callApi(baseUrl, route.path, { method: route.method, token: 'subject-mismatch-token' })).status, 401);
    }
  });
});

test('Supabase Auth outages return 503 without exposing upstream errors', async () => {
  await withApi(async (baseUrl) => {
    const response = await callApi(baseUrl, '/api/work-locations/active', {
      token: 'auth-unavailable-token',
    });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error, 'auth_service_unavailable');
    assert.equal(JSON.stringify(body).includes('private auth detail'), false);
  });
});

test('missing or inactive employee is rejected', async () => {
  await withApi(async (baseUrl) => {
    const response = await callApi(baseUrl, '/api/work-locations/active', { token: 'valid-token' });
    assert.equal(response.status, 403);
  }, { activeEmployee: false });

  await withApi(async (baseUrl, database) => {
    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(response.status, 403);
    assert.equal(database.records.length, 0);
  }, { activeEmployee: false });

  await withApi(async (baseUrl, database) => {
    database.employees.set(employeeId, { id: employeeId, is_active: false, role: 'employee' });
    const response = await callApi(baseUrl, '/api/work-locations/active', { token: 'valid-token' });
    assert.equal(response.status, 403);
  });

  await withApi(async (baseUrl, database) => {
    database.employees.set(employeeId, { id: employeeId, is_active: false, role: 'employee' });
    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(response.status, 403);
    assert.equal(database.records.length, 0);
  });
});

test('active work location returns the configured frontend contract', async () => {
  await withApi(async (baseUrl) => {
    const response = await callApi(baseUrl, '/api/work-locations/active', { token: 'valid-token' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      id: officeId,
      name: 'Test Office',
      address: null,
      latitude: 0,
      longitude: 0,
      radiusMeters: 100,
      maxAccuracyMeters: 20,
      isActive: true,
    });
  });
});

test('attendance succeeds without any configured office and stores GPS evidence', async () => {
  await withApi(async (baseUrl, database) => {
    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: {
        ...validPayload,
        latitude: -33.8688,
        longitude: 151.2093,
      },
    });
    assert.equal(response.status, 201);
    const attendance = await response.json();
    assert.equal(attendance.latitude, -33.8688);
    assert.equal(attendance.longitude, 151.2093);
    assert.equal(attendance.gps_accuracy_m, validPayload.accuracy);
    assert.equal(attendance.office_id, null);
    assert.equal(attendance.distance_to_office_m, null);
    assert.equal(attendance.is_within_geofence, null);
    assert.equal(database.photoObjects.size, 1);
  }, { activeOffice: false });

  await withApi(async (baseUrl) => {
    const response = await callApi(baseUrl, '/api/work-locations/active', { token: 'valid-token' });
    assert.equal(response.status, 404);
  }, { activeOffice: false });
});

test('invalid coordinates and accuracy are rejected', async () => {
  await withApi(async (baseUrl) => {
    const latitude = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: { ...validPayload, latitude: 91 },
    });
    assert.equal(latitude.status, 400);

    const accuracy = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: { ...validPayload, accuracy: 0 },
    });
    assert.equal(accuracy.status, 400);
  });
});

test('GPS accuracy policy is enforced without applying an office radius', async () => {
  await withApi(async (baseUrl) => {
    const accuracy = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: { ...validPayload, accuracy: 20.1 },
    });
    assert.equal(accuracy.status, 422);

    const farFromOffice = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: { ...validPayload, latitude: 0.01 },
    });
    assert.equal(farFromOffice.status, 201);
    const attendance = await farFromOffice.json();
    assert.equal(attendance.latitude, 0.01);
    assert.equal(attendance.office_id, null);
    assert.equal(attendance.distance_to_office_m, null);
  });
});

test('check-in and check-out succeed with server time and verified response', async () => {
  await withApi(async (baseUrl) => {
    const checkIn = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(checkIn.status, 201);
    const checkInRow = await checkIn.json();
    assert.equal(checkInRow.employee_id, employeeId);
    assert.equal(checkInRow.type, 'check_in');
    assert.equal(checkInRow.is_within_geofence, null);
    assert.equal(checkInRow.verification_status, 'verified');
    assert.equal(checkInRow.office_id, null);
    assert.equal(checkInRow.distance_to_office_m, null);
    assert.equal(typeof checkInRow.photo_captured_at, 'string');
    assert.notEqual(checkInRow.checked_at, validPayload.timestamp);
    const checkedAt = new Date(checkInRow.checked_at);
    const expectedAttendanceDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: config.attendanceTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(checkedAt);
    assert.equal(checkInRow.attendance_date, expectedAttendanceDate);

    const checkOut = await callApi(baseUrl, '/api/attendance/check-out', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(checkOut.status, 201);
    const checkOutRow = await checkOut.json();
    assert.equal(checkOutRow.type, 'check_out');
    assert.equal(checkOutRow.verification_status, 'verified');
    assert.equal(typeof checkOutRow.photo_captured_at, 'string');
  });
});

test('attendance requires a valid private JPEG photo reference', async () => {
  await withApi(async (baseUrl, database) => {
    const missingPhoto = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
      photo: false,
    });
    assert.equal(missingPhoto.status, 400);
    assert.equal((await missingPhoto.json()).error, 'photo_required');
    assert.equal(database.records.length, 0);

    const invalidPhotoPath = `${employeeId}/${randomUUID()}/check_in.jpg`;
    database.photoMetadata.set(invalidPhotoPath, { contentType: 'image/png', size: 1024 });
    const invalidPhoto = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: { ...validPayload, photo_path: invalidPhotoPath },
    });
    assert.equal(invalidPhoto.status, 415);
    assert.equal((await invalidPhoto.json()).error, 'invalid_photo_format');
    assert.equal(database.records.length, 0);
    assert.equal(database.photoObjects.size, 0);

    const tooLargePhotoPath = `${employeeId}/${randomUUID()}/check_in.jpg`;
    database.photoMetadata.set(tooLargePhotoPath, {
      contentType: 'image/jpeg',
      size: 5 * 1024 * 1024 + 1,
    });
    const tooLarge = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: { ...validPayload, photo_path: tooLargePhotoPath },
    });
    assert.equal(tooLarge.status, 413);
    assert.equal((await tooLarge.json()).error, 'photo_too_large');
    assert.equal(database.records.length, 0);
    assert.equal(database.photoObjects.size, 0);

    database.failPhotoVerification = true;
    const failedUpload = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(failedUpload.status, 502);
    assert.equal((await failedUpload.json()).error, 'photo_verification_failed');
    assert.equal(database.records.length, 0);
    assert.equal(database.photoObjects.size, 0);
  });
});

test('the full 5 MB photo limit remains accepted', async () => {
  await withApi(async (baseUrl, database) => {
    const photoPath = `${employeeId}/${randomUUID()}/check_in.jpg`;
    database.photoMetadata.set(photoPath, {
      contentType: 'image/jpeg',
      size: 5 * 1024 * 1024,
    });
    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: { ...validPayload, photo_path: photoPath },
    });
    assert.equal(response.status, 201);
    assert.equal(database.records[0]?.photo_path, photoPath);
    assert.equal(database.photoObjects.has(photoPath), true);
  });
});

test('photo upload paths are issued only to active authenticated employees', async () => {
  await withApi(async (baseUrl) => {
    const response = await callApi(baseUrl, '/api/attendance/photo-upload', {
      token: 'valid-token',
      method: 'POST',
      body: { type: 'check_in' },
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.match(
      result.photo_path,
      new RegExp(`^${employeeId}/[0-9a-f-]{36}/check_in\\.jpg$`)
    );
  });

  await withApi(async (baseUrl, database) => {
    const response = await callApi(baseUrl, '/api/attendance/photo-upload', {
      token: 'valid-token',
      method: 'POST',
      body: { type: 'check_in' },
    });
    assert.equal(response.status, 403);
    assert.equal(database.records.length, 0);
  }, { activeEmployee: false });
});

test('cross-employee photo references are rejected without deleting another employee object', async () => {
  await withApi(async (baseUrl, database) => {
    const otherPhoto = `${otherEmployeeId}/${randomUUID()}/check_in.jpg`;
    database.photoObjects.add(otherPhoto);
    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: { ...validPayload, photo_path: otherPhoto },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'invalid_photo_reference');
    assert.equal(database.photoObjects.has(otherPhoto), true);
    assert.equal(database.records.length, 0);
  });
});

test('database submission failure cleans up an uploaded but unrecorded photo', async () => {
  await withApi(async (baseUrl, database) => {
    database.failAttendanceCreate = true;
    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(response.status, 500);
    assert.equal(database.records.length, 0);
    assert.equal(database.photoObjects.size, 0);
  });
});

test('invalid GPS coordinates are rejected before a photo is stored', async () => {
  await withApi(async (baseUrl, database) => {
    const invalidCoordinates = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: { ...validPayload, latitude: 91 },
    });
    assert.equal(invalidCoordinates.status, 400);
    assert.equal(database.photoObjects.size, 0);
    assert.equal(database.records.length, 0);
  });
});

test('admin photo evidence is signed and unavailable to employee accounts', async () => {
  await withApi(async (baseUrl) => {
    const checkIn = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(checkIn.status, 201);

    const denied = await callApi(baseUrl, '/api/admin/attendance-photos', { token: 'valid-token' });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error, 'admin_required');
  });

  await withApi(async (baseUrl) => {
    const checkIn = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(checkIn.status, 201);

    const evidence = await callApi(baseUrl, '/api/admin/attendance-photos', {
      token: 'valid-token',
    });
    assert.equal(evidence.status, 200);
    const rows = await evidence.json();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].employee_id, employeeId);
    assert.equal(rows[0].type, 'check_in');
    assert.equal(rows[0].latitude, validPayload.latitude);
    assert.equal(rows[0].longitude, validPayload.longitude);
    assert.match(rows[0].photo_url, /^https:\/\/private\.example\//);
  }, { employeeRole: 'admin' });
});

test('duplicate check-in and invalid check-out sequence are rejected', async () => {
  await withApi(async (baseUrl) => {
    const first = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(first.status, 201);

    const duplicate = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error, 'duplicate_check_in');
  });

  await withApi(async (baseUrl) => {
    const checkOut = await callApi(baseUrl, '/api/attendance/check-out', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(checkOut.status, 409);
    assert.equal((await checkOut.json()).error, 'invalid_attendance_sequence');
  });

  await withApi(async (baseUrl) => {
    await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    const firstCheckOut = await callApi(baseUrl, '/api/attendance/check-out', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(firstCheckOut.status, 201);
    const duplicateCheckOut = await callApi(baseUrl, '/api/attendance/check-out', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    assert.equal(duplicateCheckOut.status, 409);
    assert.equal((await duplicateCheckOut.json()).error, 'duplicate_check_out');
  });
});

test('concurrent duplicate requests produce exactly one attendance row', async () => {
  await withApi(async (baseUrl, database) => {
    const send = () => callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token', method: 'POST', body: validPayload,
    });
    const responses = await Promise.all([send(), send()]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.equal(database.records.length, 1);
  });
});

test('attendance history only returns the authenticated employee records', async () => {
  await withApi(async (baseUrl, database) => {
    const date = new Date('2025-01-01T00:00:00.000Z');
    const baseRow = {
      id: randomUUID(),
      type: 'check_in' as const,
      attendance_date: date,
      checked_at: date,
      latitude: 0,
      longitude: 0,
      gps_accuracy_m: 10,
      distance_to_office_m: 5,
      is_within_geofence: true,
      office_id: officeId,
      verification_status: 'verified' as const,
      address_label: null,
      note: null,
      photo_path: null,
      photo_captured_at: null,
      created_at: date,
    };
    database.records.push(
      { ...baseRow, employee_id: employeeId },
      { ...baseRow, id: randomUUID(), employee_id: otherEmployeeId }
    );

    const response = await callApi(baseUrl, '/api/attendance/history', { token: 'valid-token' });
    assert.equal(response.status, 200);
    const records = await response.json();
    assert.equal(records.length, 1);
    assert.equal(records[0].employee_id, employeeId);

    database.employees.set(otherEmployeeId, { id: otherEmployeeId, is_active: true, role: 'employee' });
    const otherResponse = await callApi(baseUrl, '/api/attendance/history', { token: 'other-token' });
    assert.equal(otherResponse.status, 200);
    const otherRecords = await otherResponse.json();
    assert.equal(otherRecords.length, 1);
    assert.equal(otherRecords[0].employee_id, otherEmployeeId);
  });
});

test('attendance history provides a short-lived URL for the caller own selfie', async () => {
  await withApi(async (baseUrl) => {
    const checkIn = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(checkIn.status, 201);

    const response = await callApi(baseUrl, '/api/attendance/history', {
      token: 'valid-token',
    });
    assert.equal(response.status, 200);
    const records = await response.json();
    assert.equal(records.length, 1);
    assert.match(records[0].photo_url, /^https:\/\/private\.example\//);
    assert.equal(typeof records[0].photo_captured_at, 'string');
  });
});

test('multiple active offices fail closed instead of selecting an arbitrary location', async () => {
  await withApi(async (baseUrl, database) => {
    database.offices.set('00000000-0000-4000-8000-000000000011', {
      id: '00000000-0000-4000-8000-000000000011',
      name: 'Second Office',
      address: null,
      latitude: 0,
      longitude: 0,
      radius_m: 100,
      is_active: true,
      created_at: new Date(),
    });
    const response = await callApi(baseUrl, '/api/work-locations/active', { token: 'valid-token' });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'ambiguous_active_office');
  });
});

test('attendance succeeds when the configured office is inactive', async () => {
  await withApi(async (baseUrl, database) => {
    const office = database.offices.get(officeId);
    assert.ok(office);
    office.is_active = false;

    const response = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: validPayload,
    });
    assert.equal(response.status, 201);
    const attendance = await response.json();
    assert.equal(attendance.office_id, null);
    assert.equal(database.records.length, 1);
  });
});

test('malformed JSON and invalid payloads return predictable client errors', async () => {
  await withApi(async (baseUrl) => {
    const malformedJson = await fetch(`${baseUrl}/api/attendance/check-in`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' },
      body: '{broken',
    });
    assert.equal(malformedJson.status, 400);
    assert.equal((await malformedJson.json()).error, 'invalid_json');

    const invalidPayload = await callApi(baseUrl, '/api/attendance/check-in', {
      token: 'valid-token',
      method: 'POST',
      body: { ...validPayload, untrustedEmployeeId: otherEmployeeId },
    });
    assert.equal(invalidPayload.status, 400);
    assert.equal((await invalidPayload.json()).error, 'invalid_request');
  });
});

test('database failures have sanitized production responses', async () => {
  await withApi(async (baseUrl, database) => {
    database.failAttendanceReads = true;
    const response = await callApi(baseUrl, '/api/attendance/history', { token: 'valid-token' });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.deepEqual(body, {
      error: 'internal_error',
      message: 'An internal server error occurred.',
    });
    assert.equal(JSON.stringify(body).includes('private database connection detail'), false);
  }, { nodeEnv: 'production' });
});

test('CORS omits allow-origin for unconfigured origins', async () => {
  await withApi(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://untrusted.example' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });
});

test('protected database access sets Supabase RLS role and identity claims', async () => {
  await withApi(async (baseUrl, database) => {
    const response = await callApi(baseUrl, '/api/work-locations/active', { token: 'valid-token' });
    assert.equal(response.status, 200);
    assert.equal(database.roleSetupCount, 1);
    assert.equal(database.jwtClaimSetupCount, 1);
  });
});

test('backend config accepts exact origins and rejects wildcard or path origins', () => {
  const baseEnvironment = {
    DATABASE_URL: 'postgresql://api:secret@localhost:5432/app',
    DIRECT_URL: 'postgresql://api:secret@localhost:5432/app',
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_ANON_KEY: 'test-public-key',
  };
  assert.deepEqual(
    loadConfig({ ...baseEnvironment, FRONTEND_ORIGIN: 'http://localhost:5173,https://app.example' }).frontendOrigins,
    ['http://localhost:5173', 'https://app.example']
  );
  assert.throws(
    () => loadConfig({ ...baseEnvironment, FRONTEND_ORIGIN: '*' }),
    /exact HTTP\(S\) origins/
  );
  assert.throws(
    () => loadConfig({ ...baseEnvironment, FRONTEND_ORIGIN: 'https://app.example/path' }),
    /exact HTTP\(S\) origins/
  );
});