/** Journal-Suche: Bons werden nach Zahlart, Mitarbeiter, Datum, Artikel und Warengruppe gefunden. */
export interface SearchableItem { name: string; categoryId: string; taxRate: number }
export interface SearchableTx {
  timestamp: number; employeeName?: string; paymentMethod?: string; items: SearchableItem[];
}

const PAYMENT_WORDS: Record<string, string> = {
  cash: 'bar barzahlung bargeld cash',
  card: 'karte kartenzahlung ec girocard card',
};

export function normalizeSearch(value: string): string {
  return value.trim().toLocaleLowerCase('de-DE');
}

/** Zahlart in deutschen Suchbegriffen ("Bar", "Karte"), zusätzlich zum internen Wert. */
export function paymentSearchText(paymentMethod?: string): string {
  if (!paymentMethod) return '';
  return `${paymentMethod} ${PAYMENT_WORDS[paymentMethod] ?? ''}`;
}

export function itemSearchText(item: SearchableItem, categoryNames: Map<string, string>): string {
  return [item.name, categoryNames.get(item.categoryId), `${item.taxRate}%`].filter(Boolean).join(' ').toLocaleLowerCase('de-DE');
}

/** Treffer auf Bon-Ebene (Mitarbeiter, Zahlart, Datum): der ganze Bon gehört dann zum Treffer. */
export function txLevelSearchText(tx: SearchableTx, dateTexts: string[]): string {
  return [...dateTexts, tx.employeeName, paymentSearchText(tx.paymentMethod)].filter(Boolean).join(' ').toLocaleLowerCase('de-DE');
}

/**
 * Positionen für die Listenansichten bei aktiver Suche:
 * Passt der Bon selbst (Mitarbeiter, Zahlart, Datum) oder keine seiner Positionen, bleibt er vollständig;
 * sonst nur die passenden Positionen (Artikel/Warengruppe).
 */
export function filterItemsForSearch<T extends SearchableTx>(
  txs: T[], search: string, categoryNames: Map<string, string>, dateTexts: (tx: T) => string[],
): T[] {
  if (!search) return txs;
  return txs.map((tx) => {
    if (txLevelSearchText(tx, dateTexts(tx)).includes(search)) return tx;
    const matched = tx.items.filter((item) => itemSearchText(item, categoryNames).includes(search));
    return matched.length === 0 ? tx : { ...tx, items: matched };
  });
}
