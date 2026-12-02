export type JournalSort = 'newest' | 'oldest' | 'nameAsc' | 'nameDesc' | 'amountHigh' | 'amountLow' | 'quantityHigh' | 'quantityLow' | 'receiptAsc' | 'receiptDesc';

export function compareJournalTransactions(
  a: { timestamp: number; total: number },
  b: { timestamp: number; total: number },
  sort: JournalSort,
): number {
  if (sort === 'oldest') return a.timestamp - b.timestamp;
  if (sort === 'amountHigh') return b.total - a.total;
  if (sort === 'amountLow') return a.total - b.total;
  return b.timestamp - a.timestamp;
}

export function compareJournalRows(
  a: { name?: string; label?: string; total: number; count: number },
  b: { name?: string; label?: string; total: number; count: number },
  sort: JournalSort,
) {
  const nameA = a.name ?? a.label ?? '';
  const nameB = b.name ?? b.label ?? '';
  if (sort === 'nameAsc') return nameA.localeCompare(nameB, 'de-DE');
  if (sort === 'nameDesc') return nameB.localeCompare(nameA, 'de-DE');
  if (sort === 'quantityHigh') return b.count - a.count || b.total - a.total;
  if (sort === 'quantityLow') return a.count - b.count || a.total - b.total;
  if (sort === 'amountLow') return a.total - b.total || nameA.localeCompare(nameB, 'de-DE');
  return b.total - a.total || nameA.localeCompare(nameB, 'de-DE');
}


/** Sortiert Positionen innerhalb einer aufgeklappten Gruppe nach dem gewählten Kriterium (arbeitet auf einer Kopie). */
export function sortGroupItems<T extends { name?: string; price?: number; quantity: number; timestamp: number }>(
  list: readonly T[],
  sort: JournalSort,
): T[] {
  const amount = (x: T) => (x.price ?? 0) * x.quantity;
  const name = (x: T) => x.name ?? '';
  return [...list].sort((a, b) => {
    switch (sort) {
      case 'nameAsc': return name(a).localeCompare(name(b), 'de-DE') || b.timestamp - a.timestamp;
      case 'nameDesc': return name(b).localeCompare(name(a), 'de-DE') || b.timestamp - a.timestamp;
      case 'amountHigh': return amount(b) - amount(a) || b.timestamp - a.timestamp;
      case 'amountLow': return amount(a) - amount(b) || b.timestamp - a.timestamp;
      case 'quantityHigh': return b.quantity - a.quantity || b.timestamp - a.timestamp;
      case 'quantityLow': return a.quantity - b.quantity || b.timestamp - a.timestamp;
      case 'oldest': return a.timestamp - b.timestamp;
      default: return b.timestamp - a.timestamp;
    }
  });
}
