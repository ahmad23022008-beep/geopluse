import { createClient } from '@supabase/supabase-js';
import { loadConfig } from './config.js';
import { logDatabaseRuntimeConfiguration } from './dbDiagnostics.js';
import { createNetlifyHandler } from './netlifyAdapter.js';
import { createNetlifyPrismaClient } from './netlifyPrisma.js';
import { createAttendancePhotoStorage } from './photoStorage.js';

logDatabaseRuntimeConfiguration();
const config = loadConfig();
const prisma = createNetlifyPrismaClient();
const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

export const handler = createNetlifyHandler({
  prisma,
  supabase,
  config,
  photoStorage: createAttendancePhotoStorage(config),
});
