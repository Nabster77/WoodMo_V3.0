import { useEffect, useState } from 'react';
import { readPendingOutbox } from '@/lib/outbox';

export interface SyncProgress {
  /** Noch nicht in die Cloud übertragene Einträge. */
  pending: number;
  /** Größte beobachtete Warteschlange seit Beginn (Bezugsgröße für "x von y"). */
  total: number;
  /** Sekunden seit Beginn des Abgleichs. */
  seconds: number;
  /** Geschätzte Restzeit in Sekunden; null, solange noch nicht berechenbar. */
  etaSeconds: number | null;
}

/** Zeigt, dass ein Abgleich noch arbeitet: Warteschlange und Laufzeit, alle 1,5 s aktualisiert. Nur Lesen, ändert nichts am Abgleich. */
export function useSyncProgress(active: boolean): SyncProgress {
  const [state, setState] = useState<SyncProgress>({ pending: 0, total: 0, seconds: 0, etaSeconds: null });
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const started = Date.now();
    let total = 0;
    const samples: Array<{ at: number; pending: number }> = [];
    setState({ pending: 0, total: 0, seconds: 0, etaSeconds: null });
    const tick = async () => {
      let pending = 0;
      try { pending = (await readPendingOutbox()).length; } catch { /* Anzeige darf nie stören */ }
      total = Math.max(total, pending);
      const now = Date.now();
      samples.push({ at: now, pending });
      while (samples.length > 2 && now - samples[0].at > 45_000) samples.shift();
      // Restzeit aus der Geschwindigkeit der letzten ~45 s: erst nach 10 s Messzeit und nur bei sinkender Warteschlange.
      const first = samples[0];
      const elapsed = (now - first.at) / 1000;
      const rate = elapsed >= 10 ? (first.pending - pending) / elapsed : 0;
      const etaSeconds = rate > 0 && pending > 0 ? Math.ceil(pending / rate) : null;
      if (!cancelled) setState({ pending, total, seconds: Math.floor((now - started) / 1000), etaSeconds });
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
  const eta = p.etaSeconds === null ? '' : p.etaSeconds < 60 ? ' Noch etwa eine Minute.' : ` Noch etwa ${Math.ceil(p.etaSeconds / 60)} Minuten.`;
  return `${base} Läuft seit ${formatElapsed(p.seconds)}.${eta}`;
}
