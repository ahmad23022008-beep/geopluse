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
    url.searchParams.set('connect_timeout', '15');
    const tlsMode = url.searchParams.getAll('sslmode')
      .map((mode) => mode.toLowerCase())
      .find((mode) => mode === 'verify-ca' || mode === 'verify-full') ?? 'require';
    url.searchParams.set('sslmode', tlsMode);
  }
  return url.toString();
}

export function logDatabaseRuntimeConfiguration(env: NodeJS.ProcessEnv = process.env): void {
  let target = getDatabaseTarget(env);
  if (env.DATABASE_URL) {
    try {
      target = getDatabaseTarget({
        ...env,
        DATABASE_URL: getNetlifyDatabaseUrl(env.DATABASE_URL),
      });
    } catch {
      // Keep the safe, raw-URL parse result when the runtime URL is invalid.
    }
  }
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

export function reportPrismaDatabaseFailure(
  error: unknown,
  context: PrismaFailureContext
): void {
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
