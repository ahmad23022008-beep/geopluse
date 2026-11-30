import { createClient } from '@supabase/supabase-js';
import { PrismaClient } from '../generated/prisma/index.js';
import { loadConfig } from './config.js';
import { createNetlifyHandler } from './netlifyAdapter.js';
import { createAttendancePhotoStorage } from './photoStorage.js';

const config = loadConfig();
const prisma = new PrismaClient();
const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

export const handler = createNetlifyHandler({
  prisma,
  supabase,
  config,
  photoStorage: createAttendancePhotoStorage(config),
});
