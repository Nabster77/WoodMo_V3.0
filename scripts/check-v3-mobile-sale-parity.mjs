// Handykasse (28.11.2026): Der Server rechnet einen Verkauf vom Handy exakt wie das Tablet.
// Vergleicht supabase/functions/woodmo-v3-mobile/checkout.ts mit buildCheckoutTransactions (Bar und Karte, ohne Retoure)
// an vielen zufälligen Warenkörben, beiden Standorten, Steuerklassen, Pfand und mehrfachen Schüssen.
// Außerdem: Der Bon besteht die Backup-Prüfung und die Auswertungen (Steuer je Satz, Netto) wie ein Tablet-Bon.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCheckoutTransactions, checkoutTotals } from '../src/lib/checkoutTransactions.ts';
import { applyShotChoice } from '../src/lib/shotCombine.ts';
import { shotPriceForLocation } from '../src/lib/shotCatalog.ts';
import { getTaxByRate, transactionNet, transactionTax } from '../src/lib/tax.ts';
import { buildSaleTransaction, buildSaleTransactions, resolveLines } from '../supabase/functions/woodmo-v3-mobile/checkout.ts';

const round2 = (v) => Math.round(v * 100) / 100;
let seed = 20261128;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = (list) => list[Math.floor(rnd() * list.length)];
const cents = (min, max) => round2(min + Math.floor(rnd() * ((max - min) * 100)) / 100);

const shots = [
  { id: 'rum', name: 'Rum', price: 1.5 }, { id: 'amaretto', name: 'Amaretto', price: 1.8, locationPrices: { Bregenz: 2.1 } },
  { id: 'whiskey', name: 'Whiskey', price: 2.2 }, { id: 'gratis', name: 'Ohne Aufpreis', price: 0 },
];
const products = Array.from({ length: 18 }, (_, i) => ({
  id: `p${i}`, name: `Artikel ${i}`, categoryId: `c${i % 4}`, imageUrl: '', taxClass: pick(['reduced', 'standard', 'zero']),
  ...(i % 5 === 0 ? { taxRates: { Friedrichshafen: 7, Bregenz: 10 } } : {}),
  available: true, sortOrder: i, hasShot: i % 3 === 0, isPfandArticle: i % 4 === 0,
  prices: { Friedrichshafen: cents(1, 9), Bregenz: cents(1, 9) }, pfand: { Friedrichshafen: pick([0, 1, 2]), Bregenz: pick([0, 1, 2, 3]) },
}));
const catalog = new Map(products.map((p) => [p.id, p]));
const normalize = (value) => JSON.parse(JSON.stringify(value));

let checked = 0;
for (let n = 0; n < 4000; n++) {
  const location = pick(['Friedrichshafen', 'Bregenz']);
  const payment = pick(['cash', 'card']);
  const lines = [];
  for (let k = 0, count = 1 + Math.floor(rnd() * 5); k < count; k++) {
    const product = pick(products);
    const picked = product.hasShot ? Array.from({ length: Math.floor(rnd() * 4) }, () => pick(shots).id) : [];
    lines.push({ productId: product.id, quantity: 1 + Math.floor(rnd() * 9), shots: picked });
  }
  // Tablet: Warenkorb wie POSScreen.addToCart / applyShotToCart aufbauen.
  const items = lines.map((line) => {
    const product = catalog.get(line.productId);
    let shot = null; let unitPrice = product.prices[location];
    for (const id of line.shots) {
      const option = shots.find((s) => s.id === id);
      const choice = { ...option, price: shotPriceForLocation(option, location) };
      const before = shot && shot.id !== 'none' ? shot.price : 0;
      shot = applyShotChoice(shot, choice);
      unitPrice = round2(unitPrice - before + (shot?.price ?? 0));
    }
    return { product, quantity: line.quantity, shot, unitPrice, unitPfand: product.pfand[location] };
  });
  const now = 1_800_000_000_000 + n;
  const tablet = buildCheckoutTransactions({ items, location, paymentMethod: payment, given: checkoutTotals(items, location).total, now, makeId: () => `tx-${n}` });
  assert.equal(tablet.length, 1, 'ohne Retoure genau ein Bon');
  const server = buildSaleTransaction(resolveLines(lines, catalog, shots, location), location, payment, `tx-${n}`, now);
  assert.deepEqual(normalize(server), normalize(tablet[0]), `Warenkorb ${n} weicht ab`);
  // Auswertungen lesen den Bon wie einen Tablet-Bon.
  assert.equal(round2(transactionNet(server) + transactionTax(server)), round2(server.total), 'Netto + Steuer = Gesamt');
  assert.deepEqual([...getTaxByRate(server)], [...getTaxByRate(tablet[0])]);
  // Gleiche Regeln wie restore_pos_clean_backup_v3 für Originalbons: ID, Zahlart, Standort, Gesamt >= 0.
  assert.ok(server.id && ['cash', 'card'].includes(server.paymentMethod) && ['Friedrichshafen', 'Bregenz'].includes(server.location) && server.total >= 0);
  checked++;
}

// Mit Pfand-Retoure im selben Bon (Bar, Karte mit Verrechnung/Barauszahlung, reine Retoure).
const RETOURE_PRODUCT = { id: '__pfand_retoure__', name: 'Pfand-Retoure', categoryId: '__pfand__', imageUrl: '', taxClass: 'zero', available: true, sortOrder: 999999, hasShot: false, prices: { Friedrichshafen: 0, Bregenz: 0 }, pfand: { Friedrichshafen: 0, Bregenz: 0 } };
let retoureChecked = 0;
for (let n = 0; n < 3000; n++) {
  const location = pick(['Friedrichshafen', 'Bregenz']);
  const payment = pick(['cash', 'card']);
  const unit = pick([1, 2, 3, 2.5]);
  const count = 1 + Math.floor(rnd() * 6);
  const lines = [];
  for (let k = 0, c = Math.floor(rnd() * 4); k < c; k++) lines.push({ productId: pick(products).id, quantity: 1 + Math.floor(rnd() * 5), shots: [] });
  const items = lines.map((line) => { const product = catalog.get(line.productId); return { product, quantity: line.quantity, shot: null, unitPrice: product.prices[location], unitPfand: product.pfand[location] }; });
  items.push({ product: RETOURE_PRODUCT, quantity: count, shot: null, unitPrice: -unit, unitPfand: 0, isPfandRetoure: true });
  const now = 1_800_000_000_000 + n;
  // 6.12.2026: Karte nur bei Bon über 0 € (Tablet sperrt in der Bezahlmaske, Handy-Server lehnt ab).
  if (payment === 'card' && lines.length > 0 && checkoutTotals(items, location).total <= 0.004) {
    assert.throws(() => buildSaleTransactions(resolveLines(lines, catalog, shots, location, true), { count, unit }, location, payment, `tx-${n}`, now), /keine Kartenzahlung/, `Retoure-Bon ${n}: Karte bei 0 € oder Minus abgelehnt`);
    retoureChecked++;
    continue;
  }
  let k = 0;
  const tablet = buildCheckoutTransactions({ items, location, paymentMethod: payment, given: checkoutTotals(items, location).total, now, makeId: () => (k++ === 2 ? `tx-${n}-p` : `tx-${n}`) });
  const server = buildSaleTransactions(resolveLines(lines, catalog, shots, location, true), { count, unit }, location, payment, `tx-${n}`, now);
  assert.equal(server.length, tablet.length, `Retoure-Bon ${n}: Anzahl Buchungen`);
  // Tablet: split-Id aus makeId ("split-tx-n") und Auszahlungs-Id; Server nutzt dieselbe Form.
  assert.deepEqual(normalize(server), normalize(tablet), `Retoure-Bon ${n} weicht ab`);
  for (const t of server) assert.ok(t.id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(t.id));
  retoureChecked++;
}
console.log(`Handykasse: ${retoureChecked} Bons mit Retoure identisch zum Tablet.`);

// Fehlerfälle: Server lehnt ab statt falsch zu buchen.
const bad = (lines, msg) => assert.throws(() => resolveLines(lines, catalog, shots, 'Bregenz'), msg);
bad([], /leer/);
bad([{ productId: 'nope', quantity: 1, shots: [] }], /verfügbar/);
bad([{ productId: 'p1', quantity: 0, shots: [] }], /Menge/);
bad([{ productId: 'p1', quantity: 100, shots: [] }], /Menge/);
bad([{ productId: 'p1', quantity: 1, shots: ['rum'] }], /erlaubt keinen Schuss/);
bad([{ productId: 'p0', quantity: 1, shots: ['unbekannt'] }], /Schuss unbekannt/);
catalog.set('pf', { ...products[1], id: 'pf', hasIndividualPrice: true });
bad([{ productId: 'pf', quantity: 1, shots: [] }], /freien Preis/);
catalog.set('weg', { ...products[1], id: 'weg', available: false });
bad([{ productId: 'weg', quantity: 1, shots: [] }], /verfügbar/);

// Quelltext-Prüfung: Server übernimmt Preise nie vom Handy und prüft Kopplung, Kasse und Standort wie die Retoure.
const index = readFileSync(new URL('../supabase/functions/woodmo-v3-mobile/index.ts', import.meta.url), 'utf8');
const sale = index.slice(index.indexOf("action === 'sale_book'"), index.indexOf("action === 'admin_names'"));
assert.match(sale, /pairingByToken\(db, payload\.token, 'pfand'\)/);
assert.match(sale, /!isOpen\(session\.data\)/);
assert.match(sale, /location !== session\.location/);
assert.match(sale, /duplicate: true/);
assert.match(sale, /cashSessionId: session\.id, employeeId: pairing\.staff_id, employeeName: pairing\.staff_name/);
assert.doesNotMatch(sale, /payload\.(price|unitPrice|total|pfand)/, 'keine Preise vom Handy');
console.log(`Handykasse-Rechnung: ${checked} Warenkörbe stimmen mit dem Tablet überein.`);
