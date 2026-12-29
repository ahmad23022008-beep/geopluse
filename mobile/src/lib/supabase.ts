const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://mjjilkamjnjzlmhzdjgj.supabase.co';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1qamlsa2Ftam5qemxtaHpkamdqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0NSExNDAsImV4cCI6MjEwNzAyNzE0MH0.2-qn0K_ecwXhCZuMj20zBp6xnpFd1ANY_vtS0ubea24';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);