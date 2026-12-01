import { createClient } from '@supabase/supabase-js';
import { withLockTimeout } from '@/lib/lockWithTimeout';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * 1.12.: Keine Cloud-Anfrage darf ewig hängen (Funkloch, halboffene Verbindung). Nach 120 s ohne Antwort wird sie
 * abgebrochen; die Warteschlange bleibt erhalten und der nächste Versuch startet automatisch.
 */
const REQUEST_TIMEOUT_MS = 120_000;
const fetchWithTimeout: typeof fetch = (input, init) => {
  if (typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') return fetch(input, init);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const own = init?.signal;
  const signal = own && typeof AbortSignal.any === 'function' ? AbortSignal.any([own, timeout]) : own ?? timeout;
  return fetch(input, { ...init, signal });
};

export const supabase = url && anonKey
  ? createClient(url, anonKey, {
    auth: { lock: (name, _acquireTimeout, fn) => withLockTimeout(name, 8000, fn) },
    global: { fetch: fetchWithTimeout },
  })
  : null;

export const BUCKET_NAME = 'article-images';
