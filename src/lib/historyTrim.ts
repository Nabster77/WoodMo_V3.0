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
