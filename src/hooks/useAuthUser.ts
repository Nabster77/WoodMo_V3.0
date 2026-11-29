import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabaseClient';
import { readStoredAuthUser } from '@/lib/storedAuthSession';

export function useAuthUser(): string | null {
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // 29.11.: Gespeicherte Anmeldung zählt auch dann, wenn der Zugang gerade nicht erneuert werden konnte (offline).
  const email = session?.user.email ?? readStoredAuthUser()?.email;
  if (!email) return null;
  return email.split('@')[0];
}
