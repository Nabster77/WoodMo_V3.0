/**
 * 29.11.: Regeln für „Update wartet, startet dann selbst“ und die Abmeldung um Mitternacht (rein, ohne Browser testbar).
 * - Ein Update startet nie bei angemeldetem Mitarbeiter (Prüfung in App.tsx: updateSafeView && !currentStaff).
 * - Es wartet, bis (a) der Tagesabschluss gemacht und der Mitarbeiter abgemeldet ist ODER (b) Mitternacht erreicht wurde
 *   (dann wurde ein noch angemeldeter Mitarbeiter automatisch abgemeldet; die Kasse bleibt offen und wird nach dem Update fortgesetzt).
 */
export const DAY_KEY = 'woodmo_last_day_v1';
export const MIDNIGHT_KEY = 'woodmo_midnight_passed_v1';
/** Ein Mitternachts-Merker gilt bis zum nächsten Mittag (länger als jede Nacht). */
const MIDNIGHT_VALID_MS = 20 * 3_600_000;

export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Ist seit dem letzten Lauf ein neuer Kalendertag begonnen (Mitternacht überschritten, auch bei ausgeschalteter App)? */
export function dayChanged(storedDay: string | null, now: number): { changed: boolean; today: string } {
  const today = dayKey(now);
  return { changed: storedDay !== null && storedDay !== today, today };
}

export function midnightActive(passedAt: number | null, now: number): boolean {
  return passedAt !== null && Number.isFinite(passedAt) && now >= passedAt && now - passedAt < MIDNIGHT_VALID_MS;
}

export interface AutoUpdateInput {
  /** Kassenstatus der Cloud sicher geprüft. */
  registersChecked: boolean;
  /** In der Cloud sind alle Kassen endgültig abgeschlossen (Tagesabschluss gemacht). */
  allClosed: boolean;
  /** Auf diesem Gerät läuft gerade eine offene Kassensitzung. */
  openLocalSession: boolean;
  /** Mitternacht wurde seit der letzten Anmeldung erreicht. */
  midnightPassed: boolean;
}

/** Darf das Update jetzt selbst starten (Mitarbeiter muss zusätzlich abgemeldet sein)? */
export function autoUpdateAllowed(input: AutoUpdateInput): boolean {
  if (!input.registersChecked) return false;
  return input.allClosed || !input.openLocalSession || input.midnightPassed;
}

/** Jeder Schritt des Update-Ablaufs hat ein Zeitlimit: nie endlos „hängen“, immer Fehlermeldung + „Erneut“. */
export function withUpdateTimeout<T>(work: Promise<T>, ms: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${step} dauert zu lange. Bitte andere WOODMO-Fenster schließen und erneut versuchen.`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
