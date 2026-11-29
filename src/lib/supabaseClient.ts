import { createClient } from '@supabase/supabase-js';
import { withLockTimeout } from '@/lib/lockWithTimeout';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = url && anonKey
  ? createClient(url, anonKey, { auth: { lock: (name, _acquireTimeout, fn) => withLockTimeout(name, 8000, fn) } })
  : null;

export const BUCKET_NAME = 'article-images';
