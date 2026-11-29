/** 29.11.: Echte Bedienung des Tablets (Tippen, Tasten, Buchung) – NICHT der Heartbeat, die Synchronisation oder andere Hintergrundkontakte.
 * Mitternachts-Routine (Abmeldung, Warenkorb verwerfen, Kopplungen trennen, Update) läuft nur, wenn lange genug niemand bedient hat. */
export const ACTIVITY_KEY = 'woodmo_last_activity_v1';
export const IDLE_TEST_KEY = 'woodmo_idle_test_min_v1';
export const MIDNIGHT_PENDING_KEY = 'woodmo_midnight_pending_v1';
export const IDLE_MS = 2 * 60 * 60 * 1000;

function storedActivity(): number | null {
  try { const v = Number(localStorage.getItem(ACTIVITY_KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}
// Beim Start gilt die zuletzt gespeicherte Bedienung (nicht „jetzt“): Öffnen der App allein ist keine Bedienung.
let lastActivity = storedActivity() ?? Date.now();

/** 29.11.: So lange ohne echte Bedienung (Tablet, Handy, jedes Fenster), bis ein wartendes Update den angemeldeten Mitarbeiter automatisch abmelden darf. */
export const UPDATE_QUIET_MS = 60_000;

export function markActivity(now = Date.now()): void {
  lastActivity = now;
  try { localStorage.setItem(ACTIVITY_KEY, String(now)); } catch { /* ignore */ }
}

export function lastActivityAt(): number {
  try {
    const stored = Number(localStorage.getItem(ACTIVITY_KEY));
    if (Number.isFinite(stored) && stored > lastActivity) return stored; // z. B. anderes Fenster derselben App bedient
  } catch { /* ignore */ }
  return lastActivity;
}

/** Nur der Testserver (Versionsname enthält „test“) darf die Zeit verkürzen; Live bleibt immer bei 2 Stunden. */
export function isTestBuild(version: string): boolean {
  return /test/i.test(version);
}

export function idleThresholdMs(version: string): number {
  if (!isTestBuild(version)) return IDLE_MS;
  try {
    const minutes = Number(localStorage.getItem(IDLE_TEST_KEY));
    if (Number.isFinite(minutes) && minutes >= 1 && minutes < 120) return minutes * 60_000;
  } catch { /* ignore */ }
  return IDLE_MS;
}

/** true, wenn seit mindestens `thresholdMs` keine Bedienung stattfand (und die Uhr nicht rückwärts sprang). */
export function idleReached(last: number, now: number, thresholdMs: number): boolean {
  return Number.isFinite(last) && now >= last && now - last >= thresholdMs;
}

/** Bedienung an einem gekoppelten Handy (vom Server gemeldet): zählt für das Tablet, aber nur nach vorn. */
export function noteActivityAt(ts: number, now = Date.now()): void {
  if (Number.isFinite(ts) && ts > lastActivityAt() && ts <= now + 5000) markActivity(Math.min(ts, now));
}
