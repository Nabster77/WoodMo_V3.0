/**
 * 1.12. (3.47): Datenvolumen schonen, ohne Daten zu gefährden.
 * Hochladen bleibt immer sofort. Nur das wiederholte Herunterladen unveränderlicher oder selten geänderter Daten
 * (Artikelkatalog, offene Kassen, die das Gerät schon hat) läuft höchstens alle REFRESH_MS.
 * „Sync Cloud“ (manuell) erzwingt beim nächsten Durchlauf einen frischen Abruf.
 */
export const REFRESH_MS = 5 * 60_000;

let forcedAt = 0;

/** Manueller Abgleich: alles beim nächsten Durchlauf frisch laden. */
export function forceFreshSync(now = Date.now()): void {
  forcedAt = now;
}

/** Ist ein erneuter Abruf fällig (Intervall abgelaufen oder manuell erzwungen)? */
export function refreshDue(lastAt: number | undefined, now = Date.now(), intervalMs = REFRESH_MS): boolean {
  if (lastAt === undefined || lastAt <= 0) return true;
  return now - lastAt >= intervalMs || forcedAt > lastAt;
}
