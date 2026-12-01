import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Loader2, LogIn, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { readStoredAuthUser, type StoredAuthUser } from '@/lib/storedAuthSession';
import { isReachable } from '@/hooks/useCloudSync';

const ACCOUNT_DOMAIN = 'kasse.local';
/** Ereignis, mit dem „Cloud neu anmelden“ (Startbildschirm) das Anmeldefenster öffnet. */
export const CLOUD_LOGIN_EVENT = 'woodmo:cloud-login';

interface Props {
  children: (adminStartup: boolean) => ReactNode;
}

export function CloudLoginGate({ children }: Props) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  /** Gespeicherte Anmeldung, die gerade nicht erneuert werden konnte (offline/Neustart): Kasse läuft weiter, kein Anmeldefenster. */
  const [stored, setStored] = useState<StoredAuthUser | null>(null);
  /** 30.11.: Anmeldefenster über der laufenden Kasse (Kasse bleibt geöffnet, Warenkorb und Buchungen bleiben unberührt). */
  const [loginOpen, setLoginOpen] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const load = () => supabase!.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setStored(data.session ? null : readStoredAuthUser());
    }).catch(() => { if (active) { setSession(null); setStored(readStoredAuthUser()); } });
    void load();
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setStored(next ? null : readStoredAuthUser());
    });
    // Gespeicherte Anmeldung, aber noch keine gültige Sitzung: regelmäßig und bei Netzrückkehr erneut versuchen.
    const retry = () => { void load(); };
    const timer = window.setInterval(retry, 20_000);
    window.addEventListener('online', retry);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
      data.subscription.unsubscribe();
    };
  }, []);

  // Ohne gültige Sitzung (gespeicherte Anmeldung, aber nicht erneuerbar) läuft die Kasse weiter, lädt aber nichts
  // in die Cloud hoch. 1.12.: Ist der Server erreichbar und klappt eine Erneuerung nicht, kommt das Anmeldefenster
  // SOFORT (nicht erst nach 5 Minuten). Offline bleibt es zu (dann ist fehlende Erneuerung normal).
  // „Später“ schließt es für 10 Minuten.
  const noSession = !!supabase && session === null;
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  useEffect(() => {
    if (!noSession) { setLoginOpen(false); return; }
    let cancelled = false;
    const probe = async () => {
      if (Date.now() < snoozedUntil || !(await isReachable())) return;
      const refreshed = await supabase!.auth.refreshSession().catch(() => null);
      if (cancelled || refreshed?.data.session) return;
      setLoginOpen(true);
    };
    void probe();
    const repeat = window.setInterval(() => { void probe(); }, 60_000);
    return () => { cancelled = true; window.clearInterval(repeat); };
  }, [noSession, snoozedUntil]);
  // „Cloud neu anmelden“ vom Startbildschirm: ohne Sitzung Anmeldefenster, mit Sitzung nur Erneuerung versuchen.
  useEffect(() => {
    const manual = () => {
      if (noSession) setLoginOpen(true);
      else void supabase?.auth.refreshSession().catch(() => undefined);
    };
    window.addEventListener(CLOUD_LOGIN_EVENT, manual);
    return () => window.removeEventListener(CLOUD_LOGIN_EVENT, manual);
  }, [noSession]);

  if (!supabase) return children(false);
  if (session === undefined) {
    return (
      <div className="flex h-dvh items-center justify-center bg-gray-100 dark:bg-gray-900">
        <Loader2 className="h-8 w-8 animate-spin text-slate-700 dark:text-white" />
      </div>
    );
  }
  if (!session && stored) {
    return (
      <div className="contents" key={stored.id}>
        {children(stored.email.toLowerCase() === `admin@${ACCOUNT_DOMAIN}`)}
        {loginOpen && <LoginForm overlay onClose={() => { setLoginOpen(false); setSnoozedUntil(Date.now() + 10 * 60_000); }} />}
      </div>
    );
  }
  if (!session) return <LoginForm />;
  return <div className="contents" key={session.user.id}>{children(session.user.email?.toLowerCase() === `admin@${ACCOUNT_DOMAIN}`)}</div>;
}

function LoginForm({ overlay = false, onClose }: { overlay?: boolean; onClose?: () => void } = {}) {
  const [username, setUsername] = useState('Admin');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: `${username.trim().toLowerCase()}@${ACCOUNT_DOMAIN}`,
        password,
      });
      if (error) setErrorMessage(error.message);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={overlay
      ? 'fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 p-4'
      : 'flex h-dvh items-center justify-center bg-gray-100 p-4 dark:bg-gray-900'}>
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-800"
      >
        <div className="space-y-1 text-center">
          <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100">Tablet-Kasse anmelden</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Melden Sie sich bei der KassenCloud an.</p>
          {overlay && <p className="text-xs text-gray-500 dark:text-gray-400">Die Kasse läuft weiter. Bis zur Anmeldung werden keine Buchungen in die Cloud übertragen; sie bleiben auf diesem Gerät gespeichert.</p>}
          <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">Das Cloud-Passwort kennt nur der Administrator. Bitte den Administrator rufen.</p>
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Benutzer</span>
          <input
            type="text"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-base text-gray-900 focus:border-slate-900 dark:focus:border-white focus:outline-none focus:ring-2 focus:ring-slate-400/40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Passwort</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-base text-gray-900 focus:border-slate-900 dark:focus:border-white focus:outline-none focus:ring-2 focus:ring-slate-400/40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
          />
        </label>

        {errorMessage !== null && (
          <div className="flex items-start gap-2 text-sm text-red-600 dark:text-red-400">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p>Anmeldung fehlgeschlagen. Bitte Benutzer und Passwort prüfen und die Internetverbindung kontrollieren.</p>
              <p className="break-words text-xs">Fehlermeldung: {errorMessage}</p>
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:!text-slate-900 dark:hover:bg-slate-200 active:scale-95 disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
          Anmelden
        </button>
        {overlay && onClose && (
          <button type="button" onClick={onClose}
            className="w-full rounded-xl border border-gray-300 py-2.5 text-sm font-semibold text-gray-700 dark:border-gray-600 dark:text-gray-200">
            Später
          </button>
        )}
      </form>
    </div>
  );
}
