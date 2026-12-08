import type { CashSession } from '../types';

/**
 * 3.47.10: Eine in der Cloud mit Tagesabschluss abgeschlossene Kasse ist endgültig
 * (die Datenbank sperrt danach jede Änderung). Hat ein Gerät dieselbe Kasse lokal
 * noch offen – z. B. weil sich dort jemand angemeldet hat, bevor der Abschluss eines
 * anderen Geräts ankam –, übernimmt das Gerät den Cloud-Abschluss.
 * Was nur lokal vorhanden ist (Anmeldungen, Einlagen, Entnahmen, Korrekturen),
 * wird nicht stillschweigend verworfen, sondern als Sicherung zurückgegeben.
 */
export function isCloudFinalized(remote: CashSession): boolean {
  return remote.closed === true &&
    (remote.dailyCloseReceiptNumber != null || remote.dailyCloseFinalizedAt != null);
}

export interface LocalOnlyLeftover {
  sessionId: string;
  location: CashSession['location'];
  savedAt: number;
  entries: CashSession['entries'];
  corrections: CashSession['corrections'];
  activities: NonNullable<CashSession['activities']>;
  staffLoginIntervals: NonNullable<CashSession['staffLoginIntervals']>;
}

function missing<T extends { id: string }>(local: readonly T[] | undefined, remote: readonly T[] | undefined): T[] {
  const ids = new Set((remote ?? []).map((item) => item.id));
  return (local ?? []).filter((item) => !ids.has(item.id));
}

/** Liefert null, wenn die lokale Kasse nicht ersetzt werden muss. */
export function adoptCloudFinalized(local: CashSession, remote: CashSession, now = Date.now()):
  { session: CashSession; leftover: LocalOnlyLeftover | null } | null {
  if (local.id !== remote.id || local.closed || !isCloudFinalized(remote)) return null;
  const leftover: LocalOnlyLeftover = {
    sessionId: local.id,
    location: local.location,
    savedAt: now,
    entries: missing(local.entries, remote.entries),
    corrections: missing(local.corrections, remote.corrections),
    activities: missing(local.activities, remote.activities),
    staffLoginIntervals: missing(local.staffLoginIntervals, remote.staffLoginIntervals),
  };
  const empty = !leftover.entries.length && !leftover.corrections.length &&
    !leftover.activities.length && !leftover.staffLoginIntervals.length;
  // Das Cloud-Objekt unverändert übernehmen: es ist bereits in der Cloud und wird nicht erneut hochgeladen.
  return { session: remote, leftover: empty ? null : leftover };
}
