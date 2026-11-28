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
export function resolveLines(lines: SaleLine[], products: Map<string, CatalogProduct>, shots: ShotOpt[], location: Loc): ResolvedLine[] {
  if (lines.length === 0 || lines.length > 60) throw new Error('Warenkorb leer oder zu groß.');
  const out: ResolvedLine[] = [];
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product || !product.available) throw new Error('Artikel nicht (mehr) verfügbar. Bitte Katalog neu laden.');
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

/** Ein Bon wie am Tablet (reine Ware, Bar oder Karte). Bar: Gegeben = Gesamtbetrag. */
export function buildSaleTransaction(items: ResolvedLine[], location: Loc, paymentMethod: 'cash' | 'card', id: string, now: number) {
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
  const total = subtotal + totalPfand + 0;

  const taxByRate: Record<number, number> = {};
  const pfandTaxByRate: Record<number, number> = {};
  const txItems = items.map((item) => {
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
  });
  const cashPayment = paymentMethod === 'cash';
  return {
    id,
    timestamp: now,
    items: txItems,
    subtotal,
    taxByRate,
    totalNet,
    totalTax,
    totalPfand: totalPfand + 0,
    total,
    pfandTaxByRate,
    pfandNet: txItems.reduce((sum, line) => sum + (line.pfandNet ?? 0), 0),
    paymentMethod,
    amountPaid: cashPayment ? total : undefined,
    change: cashPayment ? total - total : undefined,
    location,
  };
}
