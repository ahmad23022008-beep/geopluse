import { lookup } from 'node:dns/promises';
import { createConnection } from 'node:net';
import { Prisma, type PrismaClient } from '../generated/prisma/index.js';

interface DatabaseTarget {
  configured: boolean;
  host: string | null;
  port: number | null;
  pgbouncerEnabled: boolean;
  usernameConfigured: boolean;
  passwordConfigured: boolean;
  credentialsEncodingValid: boolean | null;
  poolerUsernameMatchesProject: boolean | null;
  tlsMode: string;
  connectTimeoutSeconds: number | 'invalid' | null;
  connectionLimit: number | 'invalid' | null;
  poolTimeoutSeconds: number | 'invalid' | null;
}

interface DatabaseAddress {
  address: string;
  family: number;
}

export interface PrismaProbeClient {
  $connect(): Promise<void>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
  $transaction<T>(
    operation: (transaction: PrismaProbeTransaction) => Promise<T>,
    options: { maxWait: number; timeout: number }
  ): Promise<T>;
}

export interface PrismaProbeTransaction {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

export interface PrismaProbeResult {
  stage: 'prisma_connect' | 'select_1' | 'interactive_transaction_select_1';
  result: 'passed' | 'failed';
  error?: unknown;
}

interface SanitizedPrismaError {
  name: string;
  code?: string;
  message: string;
}

interface PrismaFailureContext {
  stage: string;
  operation?: string;
  transactionSubstage?: string;
}

const reportedErrors = new WeakSet<object>();
let connectivityProbe: Promise<void> | undefined;

export function getDatabaseTarget(env: NodeJS.ProcessEnv = process.env): DatabaseTarget {
  const rawUrl = env.DATABASE_URL;
  if (!rawUrl?.trim()) {
    return emptyDatabaseTarget(false);
  }

  try {
    const url = new URL(rawUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
      return emptyDatabaseTarget(true);
    }

    const port = url.port ? Number(url.port) : 5432;
    const isSupabaseTransactionPooler =
      url.hostname.endsWith('.pooler.supabase.com') && port === 6543;
    const usernameConfigured = Boolean(url.username);
    const passwordConfigured = Boolean(url.password);
    const credentialsEncodingValid = usernameConfigured && passwordConfigured
      ? isPercentEncodedComponent(url.username) && isPercentEncodedComponent(url.password)
      : null;
    const projectRef = getSupabaseProjectRef(env.SUPABASE_URL);
    const poolerUsernameMatchesProject = isSupabaseTransactionPooler && projectRef && usernameConfigured
      ? hasProjectSuffix(url.username, projectRef)
      : null;

    return {
      configured: true,
      host: url.hostname || null,
      port,
      pgbouncerEnabled:
        isSupabaseTransactionPooler ||
        url.searchParams.get('pgbouncer')?.toLowerCase() === 'true',
      usernameConfigured,
      passwordConfigured,
      credentialsEncodingValid,
      poolerUsernameMatchesProject,
      tlsMode: parseTlsMode(url.searchParams.get('sslmode')),
      connectTimeoutSeconds: parsePositiveInteger(url.searchParams.get('connect_timeout')),
      connectionLimit: parsePositiveInteger(url.searchParams.get('connection_limit')),
      poolTimeoutSeconds: parsePositiveInteger(url.searchParams.get('pool_timeout')),
    };
  } catch {
    return emptyDatabaseTarget(true);
  }
}

function emptyDatabaseTarget(configured: boolean): DatabaseTarget {
  return {
    configured,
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
  };
}

function isPercentEncodedComponent(value: string): boolean {
  try {
    decodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

function getSupabaseProjectRef(value: string | undefined): string | null {
  if (!value) return null;

  try {
    const hostname = new URL(value).hostname;
    return hostname.endsWith('.supabase.co')
      ? hostname.slice(0, -'.supabase.co'.length).split('.').pop() ?? null
      : null;
  } catch {
    return null;
  }
}

function hasProjectSuffix(encodedUsername: string, projectRef: string): boolean {
  try {
    const username = decodeURIComponent(encodedUsername);
    return username.length > projectRef.length + 1 && username.endsWith(`.${projectRef}`);
  } catch {
    return false;
  }
}

function parseTlsMode(value: string | null): string {
  if (!value) return 'driver_default';

  const allowedModes = new Set([
    'disable',
    'allow',
    'prefer',
    'require',
    'verify-ca',
    'verify-full',
  ]);
  return allowedModes.has(value.toLowerCase()) ? value.toLowerCase() : 'other';
}

function parsePositiveInteger(value: string | null): number | 'invalid' | null {
  if (value === null) return null;

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 'invalid';
}

export function getNetlifyDatabaseUrl(rawUrl = process.env.DATABASE_URL): string {
  if (!rawUrl) {
    throw new Error('DATABASE_URL is required to initialize Prisma.');
  }

  const url = new URL(rawUrl);
  if (
    url.hostname.endsWith('.pooler.supabase.com') &&
    url.port === '6543'
  ) {
    url.searchParams.set('pgbouncer', 'true');
    url.searchParams.set('connection_limit', '1');
    const tlsMode = url.searchParams.getAll('sslmode')
      .map((mode) => mode.toLowerCase())
      .find((mode) => mode === 'verify-ca' || mode === 'verify-full') ?? 'require';
    url.searchParams.set('sslmode', tlsMode);
  }
  return url.toString();
}

export function logDatabaseRuntimeConfiguration(env: NodeJS.ProcessEnv = process.env): void {
  const target = getDatabaseTarget(env);
  console.info('Database runtime configuration', {
    databaseUrlAvailable: target.configured,
    host: target.host,
    port: target.port,
    pgbouncerEnabled: target.pgbouncerEnabled,
    usernameConfigured: target.usernameConfigured,
    passwordConfigured: target.passwordConfigured,
    credentialsEncodingValid: target.credentialsEncodingValid,
    poolerUsernameMatchesProject: target.poolerUsernameMatchesProject,
    tlsMode: target.tlsMode,
    connectTimeoutSeconds: target.connectTimeoutSeconds,
    connectionLimit: target.connectionLimit,
    poolTimeoutSeconds: target.poolTimeoutSeconds,
  });
}

export async function reportPrismaDatabaseFailure(
  error: unknown,
  context: PrismaFailureContext,
  prisma: PrismaProbeClient
): Promise<void> {
  if (!isPrismaError(error)) return;
  if (reportedErrors.has(error)) return;
  reportedErrors.add(error);

  const target = getDatabaseTarget();
  console.error('Prisma database operation failed', {
    ...context,
    databaseUrlAvailable: target.configured,
    host: target.host,
    port: target.port,
    pgbouncerEnabled: target.pgbouncerEnabled,
    error: sanitizePrismaError(error),
  });

  if (!connectivityProbe) {
    connectivityProbe = probeDatabaseConnectivity(target, prisma).catch((diagnosticError) => {
      console.error('Database connectivity diagnostics failed', {
        stage: 'diagnostic_probe',
        error: sanitizePrismaError(diagnosticError),
      });
    });
  }
  await connectivityProbe;
}

export async function runPrismaConnectivityProbes(
  prisma: PrismaProbeClient
): Promise<PrismaProbeResult[]> {
  const results: PrismaProbeResult[] = [];

  const connectResult = await runPrismaProbe('prisma_connect', () => prisma.$connect());
  results.push(connectResult);
  if (connectResult.result === 'failed') return results;

  const selectResult = await runPrismaProbe(
    'select_1',
    async () => { await prisma.$queryRaw(Prisma.sql`SELECT 1`); }
  );
  results.push(selectResult);
  if (selectResult.result === 'failed') return results;

  const transactionResult = await runPrismaProbe(
    'interactive_transaction_select_1',
    async () => {
      await prisma.$transaction(
        async (transaction) => {
          await transaction.$queryRaw(Prisma.sql`SELECT 1`);
        },
        { maxWait: 3000, timeout: 3000 }
      );
    }
  );
  results.push(transactionResult);
  return results;
}

async function runPrismaProbe(
  stage: PrismaProbeResult['stage'],
  operation: () => Promise<unknown>
): Promise<PrismaProbeResult> {
  try {
    await operation();
    return { stage, result: 'passed' };
  } catch (error) {
    return { stage, result: 'failed', error };
  }
}

function isPrismaError(error: unknown): error is Error {
  return error instanceof Error && error.name.startsWith('Prisma');
}

export function sanitizePrismaError(error: unknown): SanitizedPrismaError {
  if (!(error instanceof Error)) {
    return { name: 'UnknownError', message: 'A non-Error value was thrown.' };
  }

  const code = getErrorCode(error);
  return {
    name: /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(error.name) ? error.name : 'PrismaError',
    ...(code ? { code } : {}),
    message: sanitizeMessage(error.message).slice(0, 1000),
  };
}

function getErrorCode(error: Error): string | undefined {
  if (
    !('code' in error) ||
    typeof error.code !== 'string' ||
    !/^[A-Za-z0-9_]{1,32}$/.test(error.code)
  ) return undefined;
  return error.code;
}

function sanitizeMessage(message: string): string {
  let sanitized = message;
  for (const [name, value] of Object.entries(process.env)) {
    if (
      value &&
      value.length >= 5 &&
      /(?:PASSWORD|PASSWD|TOKEN|SECRET|API_KEY|SERVICE_ROLE_KEY|ANON_KEY|DATABASE_URL|DIRECT_URL)/i.test(name)
    ) {
      sanitized = sanitized.split(value).join('[redacted]');
    }
  }

  return sanitized
    .replace(/postgres(?:ql)?:\/\/[^\s"'`<>]+/gi, '[redacted database URL]')
    .replace(
      /database credentials for\s+[`'"]?[^`'"\s,;]+[`'"]?/gi,
      'database credentials for [redacted user]'
    )
    .replace(/\buser(?:name)?\s+[`'"]([^`'"]+)[`'"]/gi, 'user [redacted]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted token]')
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted token]')
    .replace(
      /\b(password|passwd|pwd|token|secret|api[_-]?key)\s*[:=]\s*(['"]?)[^\s,;'"`]+/gi,
      '$1=[redacted]'
    );
}

async function probeDatabaseConnectivity(
  target: DatabaseTarget,
  prisma: PrismaProbeClient
): Promise<void> {
  await probeNetworkConnectivity(target);

  const results = await runPrismaConnectivityProbes(prisma);
  for (const result of results) {
    const details = {
      stage: result.stage,
      result: result.result,
      ...(result.error ? { error: sanitizePrismaError(result.error) } : {}),
    };
    const log = result.result === 'passed' ? console.info : console.error;
    log('Prisma diagnostic probe completed', details);
  }
}

async function probeNetworkConnectivity(target: DatabaseTarget): Promise<void> {
  const host = target.host;
  const port = target.port;
  if (!host || port === null) {
    console.error('Database connectivity diagnostics unavailable', {
      stage: 'endpoint_parse',
      databaseUrlAvailable: target.configured,
    });
    return;
  }

  let addresses: DatabaseAddress[];
  try {
    addresses = await lookupWithTimeout(host);
    console.info('Database DNS lookup completed', {
      stage: 'dns_lookup',
      host,
      addresses,
    });
  } catch (error) {
    console.error('Database DNS lookup failed', {
      stage: 'dns_lookup',
      host,
      code: getNetworkErrorCode(error),
    });
    return;
  }

  if (addresses.length === 0) {
    console.error('Database DNS lookup returned no addresses', {
      stage: 'dns_lookup',
      host,
    });
    return;
  }

  const tcpResults = await Promise.all(addresses.map(async (address) => ({
    address: address.address,
    ...(await testTcpConnection(address, port)),
  })));
  const connected = tcpResults.some((result) => result.connected);
  const log = connected ? console.info : console.error;
  log('Database TCP connection test completed', {
    stage: 'tcp_connect',
    host,
    port,
    result: connected ? 'connected' : 'failed',
    addresses: tcpResults,
  });
}

function lookupWithTimeout(host: string): Promise<DatabaseAddress[]> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      const error = new Error('DNS lookup timed out') as NodeJS.ErrnoException;
      error.code = 'ETIMEDOUT';
      reject(error);
    }, 2000);

    lookup(host, { all: true, verbatim: true }).then(
      (addresses) => {
        clearTimeout(timeout);
        resolve(addresses);
      },
      (error: NodeJS.ErrnoException) => {
        clearTimeout(timeout);
        reject(error);
      }
    );
  });
}

function testTcpConnection(
  address: DatabaseAddress,
  port: number
): Promise<{ connected: boolean; code?: string }> {
  return new Promise((resolve) => {
    const socket = createConnection({
      host: address.address,
      port,
      family: address.family,
    });
    let completed = false;

    const finish = (result: { connected: boolean; code?: string }) => {
      if (completed) return;
      completed = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(3000, () => finish({ connected: false, code: 'ETIMEDOUT' }));
    socket.once('connect', () => finish({ connected: true }));
    socket.once('error', (error: NodeJS.ErrnoException) => {
      finish({ connected: false, code: error.code ?? 'UNKNOWN' });
    });
  });
}

function getNetworkErrorCode(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code;
  }
  return 'UNKNOWN';
}
