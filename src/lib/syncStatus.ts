import { useSyncExternalStore } from 'react';

/**
 * 1.12.: Sichtbarer Zustand der Cloud-Übertragung (Kopfzeile, Diagnose, Sync-Fenster).
 * - offline: kein Netz oder Server antwortet nicht
 * - no-login: Server erreichbar, aber keine gültige Cloud-Anmeldung (Upload unmöglich, Anmeldefenster nötig)
 * - ready: Server erreichbar und angemeldet – die Warteschlange wird sofort geleert
 */
export type CloudState = 'offline' | 'no-login' | 'ready';

export interface HeldEntry {
  id: string;
  table: string;
  reason: string;
}

export interface SyncStatus {
  state: CloudState;
  /** Einträge in der Warteschlange (inkl. zurückgehaltener). -1 = unbekannt. */
  pending: number;
  /** Zurückgehaltene Einträge (Kassenkonflikt, vom Server abgelehnt). Sie bleiben gespeichert. */
  held: HeldEntry[];
  lastError: string | null;
  lastErrorAt: number | null;
  /** Letzte erfolgreiche Übertragung mindestens eines Eintrags. */
  lastUploadAt: number | null;
  /** Letzter Durchlauf, nach dem nichts Übertragbares mehr wartete. */
  lastEmptyAt: number | null;
}

const EVENT = 'woodmo-sync-status';
let status: SyncStatus = {
  state: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'ready',
  pending: -1,
  held: [],
  lastError: null,
  lastErrorAt: null,
  lastUploadAt: null,
  lastEmptyAt: null,
};

export function getSyncStatus(): SyncStatus {
  return status;
}

export function updateSyncStatus(patch: Partial<SyncStatus>): void {
  const next = { ...status, ...patch };
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT));
}

export function reportSyncError(error: string | null): void {
  updateSyncStatus(error ? { lastError: error.slice(0, 300), lastErrorAt: Date.now() } : { lastError: null, lastErrorAt: null });
}

function subscribe(callback: () => void): () => void {
  window.addEventListener(EVENT, callback);
  return () => window.removeEventListener(EVENT, callback);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, getSyncStatus, getSyncStatus);
}

/** Kurztext für die Kopfzeile. */
export function syncStatusLabel(s: SyncStatus, testMode: boolean): string {
  if (testMode) return 'Test';
  if (s.state === 'offline') return s.pending > 0 ? `offline · ${s.pending}` : 'offline';
  if (s.state === 'no-login') return 'Anmeldung fehlt';
  if (s.held.length > 0) return `${s.held.length} zur Klärung`;
  if (s.pending > 0) return `${s.pending} wartend`;
  return 'online';
}
