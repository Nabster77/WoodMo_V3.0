import type { CartItem, Location, PaymentMethod, Transaction, TransactionItem } from '@/types';
import { calcNet, calcTax } from '@/lib/format';
import { pfandReturnTaxRate, taxRateForProduct } from '@/lib/tax';

/**
 * WOODMO V3 – Bon in Buchungen umwandeln.
 *
 * Regel (Betreiber-Vorgabe 14.11.2026):
 * - Bar: Ware und Pfand-Retoure werden verrechnet, eine Barbuchung (wie bisher).
 * - Karte OHNE Pfand-Retoure: eine Kartenbuchung (wie bisher).
 * - Karte MIT Pfand-Retoure (Betreiber-Vorgabe 22.11.2026, erweitert 6.12.2026):
 *   zurückgegebene Becher werden zuerst mit Ware + Pfand der neu gekauften Ware
 *   verrechnet (1 Kaffee + 1 Becher zurück = Karte nur Kaffeepreis; 1 Wein 4,50 €
 *   + 3 € Pfand und 2 Becher zurück = Karte 1,50 €, keine Barauszahlung).
 *   Nur was den Warenwert inkl. Pfand übersteigt (Bon unter 0 €), wird bar
 *   ausgezahlt; bei Bon 0 € oder Minus ist Karte in der Bezahlmaske gesperrt:
 *     1) Kartenbuchung: Ware inkl. Pfand + verrechnete Retoure (nie < 0 €),
 *     2) Barbuchung „Pfandausgabe“: nur der Überschuss, mindert den Kassenbestand.
 *   Beide Buchungen tragen dieselbe paymentSplitId. Ist alles verrechnet,
 *   gibt es nur die Kartenbuchung. Die Karte erhöht nie den Bargeldbestand.
 * - Nur Pfand-Retoure: eine Barbuchung „Pfandausgabe“ (wie bisher).
 *
 * Pfand-Umsatzsteuer (ab 17.11.2026): Das Pfand teilt den Steuersatz des
 * Getraenks; eine Pfand-Retoure ist eine Entgeltminderung mit dem Normalsatz
 * des Standorts (pfandReturnTaxRate). Gespeichert in eigenen Feldern
 * (pfandTaxByRate/pfandNet am Bon, pfandTaxRate/pfandNet/pfandTax je Zeile);
 * taxByRate/totalNet/totalTax bleiben die Werte der Ware wie bisher.
 */
export interface CheckoutTotals {
  subtotal: number;      // Warenwert brutto ohne Pfand
  totalPfand: number;    // Pfand der verkauften Ware (>= 0)
  pfandRetoure: number;  // Pfand-Retoure (<= 0)
  total: number;         // Saldo des gesamten Bons
  totalTax: number;
  totalNet: number;
  goodsTotal: number;    // subtotal + totalPfand (was die Karte belastet)
  isPfandOnly: boolean;
  hasRetoure: boolean;
  /** Umsatzsteuer auf Pfand-Saldo je Satz (Verkauf +, Retoure −). */
  pfandTaxByRate: Record<number, number>;
  pfandNet: number;
  pfandTax: number;
  /** MwSt je Satz inkl. Pfand, aufsteigend sortiert, fuer die Anzeige. */
  taxLines: Array<{ rate: number; tax: number }>;
}

function addRate(map: Record<number, number>, rate: number, value: number): void {
  if (value) map[rate] = (map[rate] ?? 0) + value;
}

export function checkoutTotals(items: readonly CartItem[], location: Location): CheckoutTotals {
  const grossByRate = new Map<number, number>();
  const pfandTaxByRate: Record<number, number> = {};
  let totalPfand = 0;
  let pfandRetoure = 0;
  let pfandNet = 0;
  for (const item of items) {
    if (item.isPfandRetoure) {
      const amount = item.unitPrice * item.quantity;
      const rate = pfandReturnTaxRate(location);
      pfandRetoure += amount;
      pfandNet += calcNet(amount, rate);
      addRate(pfandTaxByRate, rate, calcTax(amount, rate));
      continue;
    }
    const rate = taxRateForProduct(item.product, location);
    const gross = item.unitPrice * item.quantity;
    const pfand = item.unitPfand * item.quantity;
    grossByRate.set(rate, (grossByRate.get(rate) ?? 0) + gross);
    totalPfand += pfand;
    pfandNet += calcNet(pfand, rate);
    addRate(pfandTaxByRate, rate, calcTax(pfand, rate));
  }
  const pfandTax = Object.values(pfandTaxByRate).reduce((sum, value) => sum + value, 0);
  const displayTax = new Map<number, number>();
  for (const [rate, gross] of grossByRate) displayTax.set(rate, calcTax(gross, rate));
  for (const [rate, tax] of Object.entries(pfandTaxByRate)) {
    displayTax.set(Number(rate), (displayTax.get(Number(rate)) ?? 0) + tax);
  }
  const subtotal = [...grossByRate.values()].reduce((s, v) => s + v, 0);
  const totalTax = [...grossByRate.entries()].reduce((s, [r, g]) => s + calcTax(g, r), 0);
  const totalNet = [...grossByRate.entries()].reduce((s, [r, g]) => s + calcNet(g, r), 0);
  return {
    subtotal, totalPfand, pfandRetoure, totalTax, totalNet, pfandTaxByRate, pfandNet, pfandTax,
    total: subtotal + totalPfand + pfandRetoure,
    goodsTotal: subtotal + totalPfand,
    isPfandOnly: items.length > 0 && items.every((item) => item.isPfandRetoure),
    hasRetoure: items.some((item) => item.isPfandRetoure),
    taxLines: [...displayTax.entries()].sort((a, b) => a[0] - b[0])
      .map(([rate, tax]) => ({ rate, tax })),
  };
}

const toCents = (value: number) => Math.round(value * 100);

/**
 * Card + Pfand-Retoure: returned cups are offset against goods + Pfand on the same
 * receipt first (whole cups only, card never below 0 €); the rest is paid out in cash.
 */
export function splitCardRetoure(items: readonly CartItem[]): { covered: CartItem[]; remaining: CartItem[] } {
  // 6.12.2026: Rahmen = Ware + Pfand der Ware (nicht nur das Pfand). Der Kunde zahlt den Bon-Saldo; nur was
  // darüber hinausgeht (Saldo unter 0 €), wird bar ausgezahlt.
  let capacity = items.filter((item) => !item.isPfandRetoure)
    .reduce((sum, item) => sum + toCents((item.unitPrice + item.unitPfand) * item.quantity), 0);
  const covered: CartItem[] = [];
  const remaining: CartItem[] = [];
  for (const item of items.filter((line) => line.isPfandRetoure)) {
    const unit = Math.abs(toCents(item.unitPrice));
    const count = unit > 0 ? Math.min(item.quantity, Math.floor(capacity / unit)) : 0;
    capacity -= count * unit;
    if (count > 0) covered.push({ ...item, quantity: count });
    if (item.quantity - count > 0) remaining.push({ ...item, quantity: item.quantity - count });
  }
  return { covered, remaining };
}

/** Cash paid out by the drawer for a card payment (only cups not offset). */
export function cardPfandCashPayout(items: readonly CartItem[]): number {
  return -splitCardRetoure(items).remaining.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
}

/** True when a card payment must pay out (part of) the Pfand-Retoure in cash. */
export function isCardWithCashPfandPayout(items: readonly CartItem[], paymentMethod: PaymentMethod | null): boolean {
  return paymentMethod === 'card' &&
    items.some((item) => !item.isPfandRetoure) &&
    splitCardRetoure(items).remaining.length > 0;
}

function retoureItem(item: CartItem, location: Location, pfandTaxByRate: Record<number, number>): TransactionItem {
  const amount = item.unitPrice * item.quantity;
  const rate = pfandReturnTaxRate(location);
  const pfandTax = calcTax(amount, rate);
  addRate(pfandTaxByRate, rate, pfandTax);
  return {
    productId: item.product.id,
    name: item.product.name,
    price: item.unitPrice,
    quantity: item.quantity,
    taxRate: 0,
    netPrice: item.unitPrice,
    taxAmount: 0,
    categoryId: item.product.categoryId,
    pfand: amount,
    isPfandRetoure: true,
    pfandTaxRate: rate,
    pfandNet: calcNet(amount, rate),
    pfandTax,
  };
}

function goodsItem(item: CartItem, location: Location, taxByRate: Record<number, number>, pfandTaxByRate: Record<number, number>): TransactionItem {
  const rate = taxRateForProduct(item.product, location);
  const gross = item.unitPrice * item.quantity;
  const net = calcNet(gross, rate);
  const tax = calcTax(gross, rate);
  taxByRate[rate] = (taxByRate[rate] ?? 0) + tax;
  const pfand = item.unitPfand * item.quantity;
  const pfandTax = calcTax(pfand, rate);
  addRate(pfandTaxByRate, rate, pfandTax);
  return {
    productId: item.product.id,
    name: item.shot && item.shot.id !== 'none' ? `${item.product.name} + ${item.shot.name}` : item.product.name,
    price: item.unitPrice,
    quantity: item.quantity,
    taxRate: rate,
    netPrice: net,
    taxAmount: tax,
    categoryId: item.product.categoryId,
    pfand,
    shotName: item.shot && item.shot.id !== 'none' ? item.shot.name : undefined,
    ...(pfand ? { pfandTaxRate: rate, pfandNet: calcNet(pfand, rate), pfandTax } : {}),
  };
}

function sumNet(lines: readonly TransactionItem[]): number {
  return lines.reduce((sum, line) => sum + (line.pfandNet ?? 0), 0);
}

function newId(): string {
  return `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface BuildOptions {
  items: readonly CartItem[];
  location: Location;
  paymentMethod: PaymentMethod | null;
  /** Cash handed over (only for cash payment). */
  given?: number;
  now?: number;
  makeId?: () => string;
}

/**
 * Betreiber-Vorgabe 29.11.2026: Karte nur bei einem Bon über 0 €. Bei 0 € oder Minusbetrag
 * (Rückgabe überwiegt) wird bar gebucht: bei 0 € zahlt der Kunde nichts, bei Minus wird bar
 * zurückgegeben. Bar bleibt immer buchbar, auch bei 0 € und im Minus.
 * Rückgabe: Hinweistext, wenn die Zahlart so nicht gebucht werden darf, sonst null.
 * Wird von der Bezahl-Maske geprüft (dort bucht der Bediener); der Beleg-Aufbau bleibt unverändert.
 */
export function checkoutBlockReason(items: readonly CartItem[], location: Location, paymentMethod: PaymentMethod | null): string | null {
  const { total, isPfandOnly } = checkoutTotals(items, location);
  if (items.length === 0 || isPfandOnly) return null;
  if (paymentMethod === 'card' && total <= 0.004) return 'Bei 0 € oder Minusbetrag ist keine Kartenzahlung möglich. Bitte BAR wählen.';
  return null;
}

/** Builds the 1 or 2 immutable receipts for one checkout. */
export function buildCheckoutTransactions(options: BuildOptions): Transaction[] {
  const { items, location, paymentMethod } = options;
  const now = options.now ?? Date.now();
  const makeId = options.makeId ?? newId;
  const totals = checkoutTotals(items, location);
  if (items.length === 0) throw new Error('Leerer Bon kann nicht gebucht werden.');

  const goodsLines = items.filter((item) => !item.isPfandRetoure);

  if (isCardWithCashPfandPayout(items, paymentMethod)) {
    const { covered, remaining: retoureLines } = splitCardRetoure(items);
    const cardTotals = checkoutTotals([...goodsLines, ...covered], location);
    const splitId = 'split-' + makeId();
    const taxByRate: Record<number, number> = {};
    const cardPfandTax: Record<number, number> = {};
    const cardItems = [
      ...goodsLines.map((item) => goodsItem(item, location, taxByRate, cardPfandTax)),
      ...covered.map((item) => retoureItem(item, location, cardPfandTax)),
    ];
    const card: Transaction & { paymentSplitId: string; paymentSplitRole: 'card-goods' } = {
      id: makeId(),
      timestamp: now,
      items: cardItems,
      subtotal: cardTotals.subtotal,
      taxByRate,
      totalNet: cardTotals.totalNet,
      totalTax: cardTotals.totalTax,
      totalPfand: cardTotals.totalPfand + cardTotals.pfandRetoure,
      total: cardTotals.total,
      pfandTaxByRate: cardPfandTax,
      pfandNet: sumNet(cardItems),
      paymentMethod: 'card',
      location,
      paymentSplitId: splitId,
      paymentSplitRole: 'card-goods',
    };
    // One cash payout receipt per retoure line (the POS keeps at most one).
    const payouts = retoureLines.map((item, index) => {
      const payoutPfandTax: Record<number, number> = {};
      const line = retoureItem(item, location, payoutPfandTax);
      const amount = line.price * line.quantity;
      const payout: Transaction & { paymentSplitId: string; paymentSplitRole: 'cash-pfand-payout' } = {
        id: makeId(),
        timestamp: now + 1 + index, // strictly after the card receipt
        items: [line],
        subtotal: 0,
        taxByRate: {},
        totalNet: 0,
        totalTax: 0,
        totalPfand: amount,
        total: amount,
        // taxByRate/totalTax/totalNet bleiben 0 (DB-Pruefung fuer Pfandausgaben);
        // die Entgeltminderung steht in pfandTaxByRate/pfandNet.
        pfandTaxByRate: payoutPfandTax,
        pfandNet: sumNet([line]),
        paymentMethod: 'cash',
        location,
        paymentSplitId: splitId,
        paymentSplitRole: 'cash-pfand-payout',
      };
      return payout;
    });
    return [card, ...payouts];
  }

  const taxByRate: Record<number, number> = {};
  const pfandTaxByRate: Record<number, number> = {};
  const txItems = items.map((item) => item.isPfandRetoure
    ? retoureItem(item, location, pfandTaxByRate)
    : goodsItem(item, location, taxByRate, pfandTaxByRate));
  const cashPayment = !totals.isPfandOnly && paymentMethod === 'cash';
  const given = options.given ?? 0;
  return [{
    id: makeId(),
    timestamp: now,
    items: txItems,
    subtotal: totals.subtotal,
    taxByRate,
    totalNet: totals.totalNet,
    totalTax: totals.totalTax,
    totalPfand: totals.totalPfand + totals.pfandRetoure,
    total: totals.total,
    pfandTaxByRate,
    pfandNet: sumNet(txItems),
    paymentMethod: totals.isPfandOnly ? 'cash' : (paymentMethod ?? 'cash'),
    amountPaid: cashPayment ? given : undefined,
    change: cashPayment ? given - totals.total : undefined,
    location,
  }];
}
