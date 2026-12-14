import { lookup } from 'node:dns/promises';
import { createConnection } from 'node:net';

interface DatabaseTarget {
  configured: boolean;
  host: string | null;
  port: number | null;
  pgbouncerEnabled: boolean;
}

interface DatabaseAddress {
  address: string;
  family: number;
}

const reportedErrors = new WeakSet<object>();
let connectivityProbe: Promise<void> | undefined;

export function getDatabaseTarget(env: NodeJS.ProcessEnv = process.env): DatabaseTarget {
  const rawUrl = env.DATABASE_URL;
  if (!rawUrl?.trim()) {
    return { configured: false, host: null, port: null, pgbouncerEnabled: false };
  }

  try {
    const url = new URL(rawUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
      return { configured: true, host: null, port: null, pgbouncerEnabled: false };
    }

    const port = url.port ? Number(url.port) : 5432;
    const isSupabaseTransactionPooler =
      url.hostname.endsWith('.pooler.supabase.com') && port === 6543;

    return {
      configured: true,
      host: url.hostname || null,
      port,
      pgbouncerEnabled:
        isSupabaseTransactionPooler ||
        url.searchParams.get('pgbouncer')?.toLowerCase() === 'true',
    };
  } catch {
    return { configured: true, host: null, port: null, pgbouncerEnabled: false };
  }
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
  });
}

export async function reportPrismaDatabaseFailure(error: unknown, stage: string): Promise<void> {
  if (!isPrismaError(error)) return;
  if (reportedErrors.has(error)) return;
  reportedErrors.add(error);

  const target = getDatabaseTarget();
  console.error('Prisma database operation failed', {
    stage,
    databaseUrlAvailable: target.configured,
    host: target.host,
    port: target.port,
    pgbouncerEnabled: target.pgbouncerEnabled,
    error: {
      name: error.name,
      code: getErrorCode(error),
      message: sanitizeMessage(error.message),
    },
  });

  if (!connectivityProbe) {
    connectivityProbe = probeDatabaseConnectivity(target);
  }
  await connectivityProbe;
}

function isPrismaError(error: unknown): error is Error {
  return error instanceof Error && error.name.startsWith('Prisma');
}

function getErrorCode(error: Error): string | undefined {
  if (!('code' in error) || typeof error.code !== 'string') return undefined;
  return error.code;
}

function sanitizeMessage(message: string): string {
  return message
    .replace(/postgres(?:ql)?:\/\/[^\s"'`<>]+/gi, '[redacted database URL]')
    .replace(
      /\b(password|passwd|pwd|token|secret|api[_-]?key)\s*[:=]\s*(['"]?)[^\s,;'"`]+/gi,
      '$1=[redacted]'
    );
}

async function probeDatabaseConnectivity(target: DatabaseTarget): Promise<void> {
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
