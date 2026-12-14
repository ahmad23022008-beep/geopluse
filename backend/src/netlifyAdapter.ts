import { isIP } from 'node:net';
import serverless from 'serverless-http';
import { createApp, type AppDependencies } from './app.js';

export function createNetlifyHandler(dependencies: AppDependencies) {
  const app = createApp({
    ...dependencies,
    config: { ...dependencies.config, trustProxyHops: 0 },
  });
  const wrappedHandler = serverless(app, {
    basePath: '/.netlify/functions/api',
  });

  return async (event: Record<string, unknown>, context: Record<string, unknown>) => {
    const requestContext = asRecord(event.requestContext);
    const identity = asRecord(requestContext.identity);
    const headers = asRecord(event.headers);
    const sourceIp = validIp(identity.sourceIp) ?? validIp(getHeader(headers, 'x-nf-client-connection-ip'));

    if (!sourceIp) {
      return {
        statusCode: 503,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          error: 'client_ip_unavailable',
          message: 'The hosting platform did not provide a valid client IP.',
        }),
      };
    }

    const trustedHeaders = Object.fromEntries(
      Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'x-forwarded-for')
    );
    const trustedEvent = {
      ...event,
      headers: trustedHeaders,
      requestContext: {
        ...requestContext,
        identity: { ...identity, sourceIp },
      },
    };

    return wrappedHandler(trustedEvent, context);
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function validIp(value: unknown): string | null {
  return typeof value === 'string' && isIP(value) ? value : null;
}

function getHeader(headers: Record<string, unknown>, name: string): unknown {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return entry?.[1];
}
