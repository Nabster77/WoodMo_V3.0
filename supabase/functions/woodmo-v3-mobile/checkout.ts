/**
 * WOODMO V3: Handykasse (28.11.2026) – Verkauf serverseitig berechnen.
 * Diese Datei spiegelt die Warenseite von src/lib/checkoutTransactions.ts (goodsItem, checkoutTotals,
 * buildCheckoutTransactions ohne Pfand-Retoure) sowie src/lib/shotCombine.ts, src/lib/shotCatalog.ts und
 * src/lib/tax.ts. Das Prüfskript scripts/check-v3-mobile-sale-parity.mjs vergleicht beide Seiten Zeile für Zeile.
 * Das Handy schickt nur Artikel, Menge und Schüsse; Preise, Pfand und Steuer kommen aus dem Katalog der Cloud.
 */
export type Loc = 'Friedrichshafen' | 'Bregenz';
type TaxClass = 'reduced' | 'standard' | 'zero';

export interface CatalogProduct {
  id: string; name: string; categoryId: string; taxClass: TaxClass; taxRates?: Record<Loc, number>;
  available: boolean; sortOrder: number; hasShot: boolean; hasIndividualPrice?: boolean; isPfandArticle?: boolean;
  prices: Record<Loc, number>; pfand: Record<Loc, number>; spiritType?: 'likoer' | 'schnaps';
  /** 3.47.9: nur an diesem Standort verkaufen. */
  onlyLocation?: Loc;
}

/** 3.47.9: Wird der Artikel an diesem Standort verkauft? (ohne Angabe: an beiden) */
export function soldAtLocation(product: Pick<CatalogProduct, 'onlyLocation'>, location: Loc): boolean {
  return !product.onlyLocation || product.onlyLocation === location;
}
export interface ShotOpt { id: string; name: string; price: number; locationPrices?: Partial<Record<Loc, number>> }
export interface SaleLine { productId: string; quantity: number; shots: string[] }

const TAX_RATES: Record<Loc, Record<TaxClass, number>> = {
  Friedrichshafen: { reduced: 7, standard: 19, zero: 0 },
  Bregenz: { reduced: 10, standard: 20, zero: 0 },
};
const round2 = (value: number) => Math.round(value * 100) / 100;
export const calcNet = (gross: number, rate: number) => gross / (1 + rate / 100);
export const calcTax = (gross: number, rate: number) => gross - calcNet(gross, rate);

export function taxRateForProduct(product: CatalogProduct, location: Loc): number {
  return product.taxRates?.[location] ?? TAX_RATES[location][product.taxClass];
}
export function shotPriceForLocation(shot: ShotOpt, location: Loc): number {
  return shot.locationPrices?.[location] ?? shot.price;
}

// ---- Schüsse (wie shotCombine.ts) ----
export interface CombinedShot { id: string; name: string; price: number }
function shotParts(shot: CombinedShot | null): string[] {
  if (!shot || shot.id === 'none') return [];
  return shot.name.split(' + ').filter(Boolean).flatMap((part) => {
    const grouped = /^(\d+)× (.+)$/.exec(part);
    return grouped ? Array<string>(Number(grouped[1])).fill(grouped[2]) : [part];
  });
}
function shotLabel(parts: string[]): string {
  const counts = new Map<string, number>();
  for (const name of parts) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, n]) => (n > 1 ? `${n}× ${name}` : name)).join(' + ');
}
export function applyShotChoice(current: CombinedShot | null, choice: CombinedShot): CombinedShot | null {
  if (!current) return { id: choice.id, name: choice.name, price: round2(choice.price) };
  return {
    id: `${current.id}+${choice.id}`,
    name: shotLabel([...shotParts(current), choice.name]),
    price: round2(current.price + choice.price),
  };
}

export interface ResolvedLine { product: CatalogProduct; quantity: number; shot: CombinedShot | null; unitPrice: number; unitPfand: number }

/** Prüft die Zeilen des Handys gegen den Katalog und berechnet Einzelpreis und Pfand. Wirft Error mit Klartext. */
export function resolveLines(lines: SaleLine[], products: Map<string, CatalogProduct>, shots: ShotOpt[], location: Loc, allowEmpty = false): ResolvedLine[] {
  if ((lines.length === 0 && !allowEmpty) || lines.length > 60) throw new Error('Warenkorb leer oder zu groß.');
  const out: ResolvedLine[] = [];
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product || !product.available || !soldAtLocation(product, location)) throw new Error('Artikel nicht (mehr) verfügbar. Bitte Katalog neu laden.');
    if (product.hasIndividualPrice) throw new Error(`„${product.name}“ hat einen freien Preis und geht nur am Tablet.`);
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) throw new Error('Menge ungültig (1–99).');
    if (!Array.isArray(line.shots) || line.shots.length > 8) throw new Error('Schussangabe ungültig.');
    if (line.shots.length && !product.hasShot) throw new Error(`„${product.name}“ erlaubt keinen Schuss.`);
    let shot: CombinedShot | null = null;
    for (const id of line.shots) {
      const option = shots.find((s) => s.id === id);
      if (!option) throw new Error('Schuss unbekannt. Bitte Katalog neu laden.');
      shot = applyShotChoice(shot, { id: option.id, name: option.name, price: shotPriceForLocation(option, location) });
    }
    const base = product.prices?.[location];
    const pfand = product.pfand?.[location];
    if (typeof base !== 'number' || !Number.isFinite(base) || typeof pfand !== 'number' || !Number.isFinite(pfand)) throw new Error(`Preis für „${product.name}“ fehlt.`);
    out.push({ product, quantity: line.quantity, shot, unitPrice: round2(base + (shot?.price ?? 0)), unitPfand: pfand });
  }
  return out;
}

function addRate(map: Record<number, number>, rate: number, value: number): void {
  if (value) map[rate] = (map[rate] ?? 0) + value;
}
const toCents = (value: number) => Math.round(value * 100);
const PFAND_RETURN_RATE: Record<Loc, number> = { Friedrichshafen: 19, Bregenz: 20 }; // Normalsatz (tax.ts pfandReturnTaxRate)

/** Pfand-Retoure im Bon (Anzahl und Pfand je Stück, wie am Tablet addPfandRetoureToCart). */
export interface RetoureInput { count: number; unit: number }

function goodsTotals(items: ResolvedLine[], location: Loc) {
  const grossByRate = new Map<number, number>();
  let totalPfand = 0;
  for (const item of items) {
    const rate = taxRateForProduct(item.product, location);
    grossByRate.set(rate, (grossByRate.get(rate) ?? 0) + item.unitPrice * item.quantity);
    totalPfand += item.unitPfand * item.quantity;
  }
  const subtotal = [...grossByRate.values()].reduce((s, v) => s + v, 0);
  const totalTax = [...grossByRate.entries()].reduce((s, [r, g]) => s + calcTax(g, r), 0);
  const totalNet = [...grossByRate.entries()].reduce((s, [r, g]) => s + calcNet(g, r), 0);
  return { subtotal, totalTax, totalNet, totalPfand };
}

function goodsItem(item: ResolvedLine, location: Loc, taxByRate: Record<number, number>, pfandTaxByRate: Record<number, number>) {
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

function retoureItem(count: number, unit: number, location: Loc, pfandTaxByRate: Record<number, number>) {
  const price = -unit;
  const amount = price * count;
  const rate = PFAND_RETURN_RATE[location];
  const pfandTax = calcTax(amount, rate);
  addRate(pfandTaxByRate, rate, pfandTax);
  return {
    productId: '__pfand_retoure__', name: 'Pfand-Retoure', price, quantity: count, taxRate: 0, netPrice: price, taxAmount: 0,
    categoryId: '__pfand__', pfand: amount, isPfandRetoure: true, pfandTaxRate: rate, pfandNet: calcNet(amount, rate), pfandTax,
  };
}
const sumNet = (lines: Array<{ pfandNet?: number }>) => lines.reduce((sum, line) => sum + (line.pfandNet ?? 0), 0);

/** Karte + Retoure: Becher werden zuerst mit Ware + Pfand der Ware verrechnet (ganze Becher, Karte nie unter 0 €), Rest bar (splitCardRetoure). 6.12.2026 */
export function splitCardRetoure(items: ResolvedLine[], retoure: RetoureInput): { covered: number; remaining: number } {
  const capacity = items.reduce((sum, item) => sum + toCents((item.unitPrice + item.unitPfand) * item.quantity), 0);
  const unit = Math.abs(toCents(-retoure.unit));
  const covered = unit > 0 ? Math.min(retoure.count, Math.floor(capacity / unit)) : 0;
  return { covered, remaining: retoure.count - covered };
}

/** Bon(s) wie am Tablet (buildCheckoutTransactions): Bar = eine Buchung; Karte mit Rest-Retoure = Karte + Barauszahlung (gleiche paymentSplitId). */
export function buildSaleTransactions(items: ResolvedLine[], retoure: RetoureInput | null, location: Loc, paymentMethod: 'cash' | 'card', id: string, now: number) {
  const r = retoure && retoure.count > 0 ? retoure : null;
  if (items.length === 0 && !r) throw new Error('Warenkorb leer.');
  const goods = goodsTotals(items, location);
  const retoureAmount = r ? -r.unit * r.count : 0;
  const pureRetoure = items.length === 0;
  // 6.12.2026: Karte nur bei Bon über 0 € (wie am Tablet, checkoutBlockReason). Bei 0 € oder Minus bar buchen.
  if (r && !pureRetoure && paymentMethod === 'card' && goods.subtotal + goods.totalPfand + retoureAmount <= 0.004) {
    throw new Error('Bei 0 € oder Minusbetrag ist keine Kartenzahlung möglich. Bitte BAR wählen.');
  }

  if (r && !pureRetoure && paymentMethod === 'card') {
    const { covered, remaining } = splitCardRetoure(items, r);
    if (remaining > 0) {
      const splitId = 'split-' + id;
      const taxByRate: Record<number, number> = {};
      const cardPfandTax: Record<number, number> = {};
      const cardItems: Array<Record<string, unknown> & { pfandNet?: number }> = items.map((item) => goodsItem(item, location, taxByRate, cardPfandTax));
      let coveredAmount = 0;
      if (covered > 0) { cardItems.push(retoureItem(covered, r.unit, location, cardPfandTax)); coveredAmount = -r.unit * covered; }
      const card = {
        id, timestamp: now, items: cardItems, subtotal: goods.subtotal, taxByRate, totalNet: goods.totalNet, totalTax: goods.totalTax,
        totalPfand: goods.totalPfand + coveredAmount, total: goods.subtotal + goods.totalPfand + coveredAmount,
        pfandTaxByRate: cardPfandTax, pfandNet: sumNet(cardItems), paymentMethod: 'card', location,
        paymentSplitId: splitId, paymentSplitRole: 'card-goods',
      };
      const payoutPfandTax: Record<number, number> = {};
      const line = retoureItem(remaining, r.unit, location, payoutPfandTax);
      const amount = line.price * line.quantity;
      const payout = {
        id: id.slice(0, 61) + '-p', timestamp: now + 1, items: [line], subtotal: 0, taxByRate: {}, totalNet: 0, totalTax: 0,
        totalPfand: amount, total: amount, pfandTaxByRate: payoutPfandTax, pfandNet: sumNet([line]), paymentMethod: 'cash', location,
        paymentSplitId: splitId, paymentSplitRole: 'cash-pfand-payout',
      };
      return [card, payout];
    }
  }

  const taxByRate: Record<number, number> = {};
  const pfandTaxByRate: Record<number, number> = {};
  const txItems: Array<Record<string, unknown> & { pfandNet?: number }> = items.map((item) => goodsItem(item, location, taxByRate, pfandTaxByRate));
  if (r) txItems.push(retoureItem(r.count, r.unit, location, pfandTaxByRate));
  const total = goods.subtotal + goods.totalPfand + retoureAmount;
  const cashPayment = !pureRetoure && paymentMethod === 'cash';
  return [{
    id, timestamp: now, items: txItems, subtotal: goods.subtotal, taxByRate, totalNet: goods.totalNet, totalTax: goods.totalTax,
    totalPfand: goods.totalPfand + retoureAmount, total, pfandTaxByRate, pfandNet: sumNet(txItems),
    paymentMethod: pureRetoure ? 'cash' : paymentMethod,
    amountPaid: cashPayment ? total : undefined, change: cashPayment ? total - total : undefined, location,
  }];
}

/** Reiner Warenverkauf ohne Retoure (ein Bon). */
export function buildSaleTransaction(items: ResolvedLine[], location: Loc, paymentMethod: 'cash' | 'card', id: string, now: number) {
  return buildSaleTransactions(items, null, location, paymentMethod, id, now)[0];
}
