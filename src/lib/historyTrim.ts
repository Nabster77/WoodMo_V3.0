import type { CashSession, Transaction } from '@/types';

/** Ab dieser Belegung des Buchungsspeichers (Zeichen im localStorage) wird aufgeräumt. */
export const TRIM_TRIGGER_CHARS = 2_500_000;
/** Ziel nach dem Aufräumen. Der Browser erlaubt je Seite ca. 5 Mio. Zeichen; Platz für Kassen, Katalog, Einstellungen. */
export const TRIM_TARGET_CHARS = 1_800_000;
/** Bons der letzten zwei Kalendertage bleiben immer lokal. */
const KEEP_RECENT_DAYS = 2;

/**
 * Reine Auswahl: Welche Bons dürfen aus dem lokalen Speicher entfernt werden? Bons bleiben IMMER, wenn
 *  - sie noch in der Warteschlange stehen (nicht in der Cloud bestätigt; die Warteschlange selbst liegt ohnehin getrennt in IndexedDB),
 *  - ihre Kasse lokal bekannt und nicht endgültig abgeschlossen ist (offene Kasse, Tagesabschluss steht aus),
 *  - sie jünger als zwei Kalendertage sind,
 *  - kein Zeitstempel vorhanden ist.
 * Entfernt wird nur von alt nach neu und nur so viel, bis das Ziel erreicht ist. Die Cloud behält alle Bons.
 */
export function selectTransactionsToKeep(
  transactions: Transaction[], sessions: CashSession[], pendingIds: ReadonlySet<string>, now: number,
  triggerChars = TRIM_TRIGGER_CHARS, targetChars = TRIM_TARGET_CHARS,
): Transaction[] {
  const size = (list: Transaction[]) => JSON.stringify(list).length;
  if (size(transactions) <= triggerChars) return transactions;
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (KEEP_RECENT_DAYS - 1));
  const finalSessions = new Set(sessions
    .filter(s => s.closed === true && !!s.dailyCloseSnapshot && !!s.dailyCloseReceiptNumber).map(s => s.id));
  const knownSessions = new Set(sessions.map(s => s.id));
  const protectedTx = (t: Transaction) =>
    pendingIds.has(t.id) || typeof t.timestamp !== 'number' || t.timestamp >= cutoff.getTime() ||
    (!!t.cashSessionId && knownSessions.has(t.cashSessionId) && !finalSessions.has(t.cashSessionId));
  const removable = transactions.filter(t => !protectedTx(t)).sort((a, b) => a.timestamp - b.timestamp);
  const drop = new Set<string>();
  let chars = size(transactions);
  for (const t of removable) {
    if (chars <= targetChars) break;
    drop.add(t.id);
    chars -= JSON.stringify(t).length + 1;
  }
  return drop.size === 0 ? transactions : transactions.filter(t => !drop.has(t.id));
}

/** Ab dieser Belegung der lokalen Kassensitzungen (Zeichen im localStorage) wird aufgeräumt. */
export const SESSION_TRIM_TRIGGER_CHARS = 1_800_000;
/** Ziel nach dem Aufräumen für die Kassensitzungen. */
export const SESSION_TRIM_TARGET_CHARS = 1_200_000;
/** Endgültig abgeschlossene Kassen der letzten drei Kalendertage bleiben immer lokal. */
const KEEP_RECENT_SESSION_DAYS = 3;

/**
 * 7.12.: Reine Auswahl der Kassensitzungen für die lokale Anzeigekopie (localStorage). Die Sitzungen der Cloud sind zusammen viel größer
 * als der Browserspeicher (Live 7,7 Mio. Zeichen, einzelne über 500.000); sonst wird gar nichts gespeichert und eine offene Kasse fehlt nach dem Neustart.
 * Sitzungen bleiben IMMER, wenn sie offen oder nicht endgültig abgeschlossen sind, keinen Zeitstempel haben oder jünger als drei Kalendertage sind.
 * Entfernt werden nur endgültig abgeschlossene, ältere Sitzungen (alt nach neu), und nur bis das Ziel erreicht ist. Im Arbeitsspeicher und in der Cloud bleibt alles.
 */
export function selectSessionsToKeep(
  sessions: CashSession[], now: number,
  triggerChars = SESSION_TRIM_TRIGGER_CHARS, targetChars = SESSION_TRIM_TARGET_CHARS, keepDays = KEEP_RECENT_SESSION_DAYS,
): CashSession[] {
  const size = (list: CashSession[]) => JSON.stringify(list).length;
  if (size(sessions) <= triggerChars) return sessions;
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (Math.max(1, keepDays) - 1));
  const lastTouch = (s: CashSession) => Math.max(s.dailyCloseFinalizedAt ?? 0, s.closedAt ?? 0, s.openedAt ?? 0);
  const isFinal = (s: CashSession) => s.closed === true && !!s.dailyCloseSnapshot && !!s.dailyCloseReceiptNumber && !!s.dailyCloseFinalizedAt;
  const removable = sessions
    .filter((s) => isFinal(s) && typeof s.openedAt === 'number' && lastTouch(s) < cutoff.getTime())
    .sort((a, b) => lastTouch(a) - lastTouch(b));
  const drop = new Set<string>();
  let chars = size(sessions);
  for (const s of removable) {
    if (chars <= targetChars) break;
    drop.add(s.id);
    chars -= JSON.stringify(s).length + 1;
  }
  return drop.size === 0 ? sessions : sessions.filter((s) => !drop.has(s.id));
}
