
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { ZodError, z } from 'zod';
import type { PrismaClient } from '../generated/prisma/index.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiConfig } from './config.js';
import { createAuthMiddleware, type AuthenticatedRequest } from './auth.js';
import {
  attendancePayloadSchema,
  createAttendancePhotoPath,
  createAttendance,
  getAttendancePhotoEvidence,
  getActiveWorkLocation,
  getAttendanceHistory,
  serializeAttendance,
} from './attendance.js';
import { ApiError } from './errors.js';
import { reportPrismaDatabaseFailure } from './dbDiagnostics.js';
import type { AttendancePhotoStorage } from './photoStorage.js';

export interface AppDependencies {
  prisma: PrismaClient;
  supabase: SupabaseClient;
  config: ApiConfig;
  photoStorage: AttendancePhotoStorage;
}

export function createApp({ prisma, supabase, config, photoStorage }: AppDependencies) {
  const app = express();
  const authenticate = createAuthMiddleware(supabase);

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.frontendOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  }));
  app.use(express.json({ limit: '20kb', strict: true }));
  app.use('/api', rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({
        error: 'rate_limited',
        message: 'Too many requests. Try again later.',
      });
    },
  }));

  app.get('/api/health', (_request, response) => {
    response.status(200).json({
      status: 'ok',
      service: 'geopulse-attendance-api',
    });
  });

  app.get('/api/work-locations/active', authenticate, async (request, response, next) => {
    try {
      const authRequest = request as AuthenticatedRequest;

      if (!authRequest.authUser || !authRequest.authClaims) {
        throw new ApiError(401, 'unauthorized', 'Authentication is required.');
      }

      const location = await getActiveWorkLocation(
        prisma,
        authRequest.authUser.id,
        authRequest.authClaims,
        config.maxGpsAccuracyMeters
      );

      response.status(200).json(location);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/attendance/photo-upload', authenticate, async (request, response, next) => {
    try {
      const authRequest = request as AuthenticatedRequest;

      if (!authRequest.authUser || !authRequest.authClaims) {
        throw new ApiError(401, 'unauthorized', 'Authentication is required.');
      }

      const { type } = z.object({
        type: z.enum(['check_in', 'check_out']),
      }).strict().parse(request.body);

      const photoPath = await createAttendancePhotoPath(
        prisma,
        authRequest.authUser.id,
        authRequest.authClaims,
        type
      );

      response.status(201).json({ photo_path: photoPath });
    } catch (error) {
      next(error);
    }
  });

  const postAttendance = (type: 'check_in' | 'check_out') => async (
    request: express.Request,
    response: express.Response,
    next: express.NextFunction
  ) => {
    const authRequest = request as AuthenticatedRequest;
    let cleanupPath: string | undefined;
    let attendanceCommitted = false;

    try {
      if (!authRequest.authUser || !authRequest.authClaims || !authRequest.accessToken) {
        throw new ApiError(401, 'unauthorized', 'Authentication is required.');
      }

      const body = request.body;

      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ApiError(400, 'invalid_request', 'Request body is invalid.');
      }

      const photoPath = 'photo_path' in body && typeof body.photo_path === 'string'
        ? body.photo_path
        : null;

      if (!photoPath) {
        throw new ApiError(400, 'photo_required', 'A confirmed selfie photo reference is required.');
      }

      const photoPathParts = photoPath.split('/');
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

      if (
        photoPathParts.length !== 3 ||
        photoPathParts[0] !== authRequest.authUser.id ||
        !uuidPattern.test(photoPathParts[1] ?? '') ||
        photoPathParts[2] !== `${type}.jpg`
      ) {
        throw new ApiError(400, 'invalid_photo_reference', 'Attendance photo reference is invalid.');
      }

      cleanupPath = photoPath;

      await photoStorage.verify(authRequest.accessToken, photoPath);

      const attendanceFields = { ...body };
      delete attendanceFields.photo_path;

      const payload = attendancePayloadSchema.parse(attendanceFields);
      const capturedAt = new Date();

      const row = await createAttendance(
        prisma,
        config,
        authRequest.authUser.id,
        authRequest.authClaims,
        type,
        payload,
        {
          attendanceId: photoPathParts[1]!,
          path: photoPath,
          capturedAt,
        }
      );

      attendanceCommitted = true;

      const result = serializeAttendance(row);

      if (
        result.verification_status !== 'verified' ||
        result.latitude === null ||
        result.longitude === null ||
        result.gps_accuracy_m === null ||
        !result.photo_captured_at
      ) {
        throw new ApiError(
          500,
          'attendance_verification_failed',
          'Server could not verify the attendance record.'
        );
      }

      response.status(201).json(result);
    } catch (error) {
      if (cleanupPath && authRequest.accessToken && !attendanceCommitted) {
        try {
          await photoStorage.remove(authRequest.accessToken, cleanupPath);
        } catch (cleanupError) {
          console.error('Failed to clean up an unrecorded attendance photo', {
            path: cleanupPath,
            error: cleanupError instanceof Error
              ? cleanupError.message
              : 'Unknown cleanup error',
          });
        }
      }

      next(error);
    }
  };

  app.post('/api/attendance/check-in', authenticate, postAttendance('check_in'));
  app.post('/api/attendance/check-out', authenticate, postAttendance('check_out'));

  app.get('/api/attendance/history', authenticate, async (request, response, next) => {
    try {
      const authRequest = request as AuthenticatedRequest;

      if (!authRequest.authUser || !authRequest.authClaims || !authRequest.accessToken) {
        throw new ApiError(401, 'unauthorized', 'Authentication is required.');
      }

      const accessToken = authRequest.accessToken;
      const requestedLimit = request.query.limit === undefined
        ? 30
        : Number(request.query.limit);

      if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
        throw new ApiError(400, 'invalid_limit', 'History limit must be an integer between 1 and 100.');
      }

      const records = await getAttendanceHistory(
        prisma,
        authRequest.authUser.id,
        authRequest.authClaims,
        requestedLimit
      );

      const history = await Promise.all(records.map(async (row) => ({
        ...serializeAttendance(row),
        photo_url:
          row.photo_path && row.photo_captured_at
            ? await photoStorage.createSignedUrl(accessToken, row.photo_path)
            : null,
      })));

      response.status(200).json(history);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/admin/attendance-photos', authenticate, async (request, response, next) => {
    try {
      const authRequest = request as AuthenticatedRequest;

      if (!authRequest.authUser || !authRequest.authClaims || !authRequest.accessToken) {
        throw new ApiError(401, 'unauthorized', 'Authentication is required.');
      }

      const requestedLimit = request.query.limit === undefined
        ? 50
        : Number(request.query.limit);

      if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
        throw new ApiError(400, 'invalid_limit', 'Photo evidence limit must be an integer between 1 and 100.');
      }

      const records = await getAttendancePhotoEvidence(
        prisma,
        authRequest.authUser.id,
        authRequest.authClaims,
        requestedLimit
      );

      const evidence = await Promise.all(records.map(async (row) => {
        if (!row.photo_path || !row.photo_captured_at) {
          throw new ApiError(500, 'invalid_photo_record', 'Attendance photo metadata is incomplete.');
        }

        return {
          ...serializeAttendance(row),
          photo_url: await photoStorage.createSignedUrl(
            authRequest.accessToken!,
            row.photo_path
          ),
        };
      }));

      response.status(200).json(evidence);
    } catch (error) {
      next(error);
    }
  });

  app.use((_request, _response, next) => {
    next(new ApiError(404, 'not_found', 'Endpoint not found.'));
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }

    if (error instanceof ApiError) {
      response.status(error.status).json({
        error: error.code,
        message: error.message,
      });
      return;
    }

    if (error instanceof ZodError) {
      response.status(400).json({
        error: 'invalid_request',
        message: 'Request body is invalid.',
        details: error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    if (error instanceof SyntaxError && 'body' in error) {
      response.status(400).json({
        error: 'invalid_json',
        message: 'Request body must be valid JSON.',
      });
      return;
    }

    if (
      error &&
      typeof error === 'object' &&
      'type' in error &&
      error.type === 'entity.too.large'
    ) {
      response.status(413).json({
        error: 'payload_too_large',
        message: 'Request body exceeds the allowed size.',
      });
      return;
    }

    if (config.nodeEnv !== 'test') {
      void reportPrismaDatabaseFailure(error, { stage: 'request_handler' }, prisma);
      if (!(error instanceof Error && error.name.startsWith('Prisma'))) {
        console.error('Unhandled API error', {
          name: error instanceof Error ? error.name : 'UnknownError',
        });
      }
    }

    response.status(500).json({
      error: 'internal_error',
      message: 'An internal server error occurred.',
    });
  };

  app.use(errorHandler);

  return app;
}
