import { useEffect, useState } from 'react';
import { readPendingOutbox } from '@/lib/outbox';

export interface SyncProgress {
  /** Noch nicht in die Cloud übertragene Einträge. */
  pending: number;
  /** Größte beobachtete Warteschlange seit Beginn (Bezugsgröße für "x von y"). */
  total: number;
  /** Sekunden seit Beginn des Abgleichs. */
  seconds: number;
}

/** Zeigt, dass ein Abgleich noch arbeitet: Warteschlange und Laufzeit, alle 1,5 s aktualisiert. Nur Lesen, ändert nichts am Abgleich. */
export function useSyncProgress(active: boolean): SyncProgress {
  const [state, setState] = useState<SyncProgress>({ pending: 0, total: 0, seconds: 0 });
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const started = Date.now();
    let total = 0;
    setState({ pending: 0, total: 0, seconds: 0 });
    const tick = async () => {
      let pending = 0;
      try { pending = (await readPendingOutbox()).length; } catch { /* Anzeige darf nie stören */ }
      total = Math.max(total, pending);
      if (!cancelled) setState({ pending, total, seconds: Math.floor((Date.now() - started) / 1000) });
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1500);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [active]);
  return state;
}

export function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function syncProgressText(p: SyncProgress): string {
  const base = p.total > 0 && p.pending > 0
    ? `Noch ${p.pending} von ${p.total} Einträgen werden übertragen.`
    : 'Daten werden abgeglichen.';
  return `${base} Läuft seit ${formatElapsed(p.seconds)}.`;
}
