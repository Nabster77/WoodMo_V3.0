// WOODMO V3: Sperre in der Bezahl-Maske (Betreiber-Vorgabe 29.11.2026).
// Karte nur bei Bon über 0 €, nie ein Minusbetrag; Bar bei 0 € wird gebucht;
// reine Pfandausgabe bleibt eine erlaubte Barbuchung.
import { register } from 'tsx/esm/api';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const tsconfig = fileURLToPath(new URL('../tsconfig.app.json', import.meta.url));
const unregister = register({ tsconfig });
try {
  const { checkoutBlockReason } = await import('../src/lib/checkoutTransactions.ts');
  const product = (id, name, price, pfand) => ({
    id, name, categoryId: 'cat', imageUrl: '', taxClass: 'standard', available: true, sortOrder: 1,
    hasShot: false, prices: { Friedrichshafen: price, Bregenz: price }, pfand: { Friedrichshafen: pfand, Bregenz: pfand },
  });
  const line = (p, quantity) => ({ product: p, quantity, shot: null, unitPrice: p.prices.Bregenz, unitPfand: p.pfand.Bregenz });
  const retoure = (amount, count) => ({
    product: { ...product('__pfand_retoure__', 'Pfand-Retoure', 0, 0), categoryId: '__pfand__' },
    quantity: count, shot: null, unitPrice: -(amount / count), unitPfand: 0, isPfandRetoure: true,
  });
  const zirbe = product('p-z', 'Zirbe', 3, 0);
  const kaffee = product('p-k', 'Kaffee', 4, 3);
  const at = (items, method) => checkoutBlockReason(items, 'Bregenz', method);

  let passed = 0;
  const test = (name, fn) => { fn(); passed++; console.log('BESTANDEN:', name); };

  test('Zirbe 3 € + 1 Pfand-Retoure 3 € = 0 €: Karte gesperrt', () => {
    assert.match(at([line(zirbe, 1), retoure(3, 1)], 'card') ?? '', /0 €/);
  });
  test('Gleicher Bon 0 € per Bar: erlaubt (wird gebucht)', () => {
    assert.equal(at([line(zirbe, 1), retoure(3, 1)], 'cash'), null);
  });
  test('Minusbetrag aus Ware + Retoure: weder Bar noch Karte', () => {
    const items = [line(zirbe, 1), retoure(9, 3)];
    assert.match(at(items, 'cash') ?? '', /Minusbetrag/);
    assert.match(at(items, 'card') ?? '', /Minusbetrag/);
    assert.match(at(items, null) ?? '', /Minusbetrag/);
  });
  test('Reine Pfandausgabe bleibt erlaubt', () => {
    assert.equal(at([retoure(9, 3)], 'cash'), null);
    assert.equal(at([retoure(9, 3)], null), null);
  });
  test('Normaler Verkauf: Karte und Bar erlaubt', () => {
    assert.equal(at([line(kaffee, 2)], 'card'), null);
    assert.equal(at([line(kaffee, 2)], 'cash'), null);
  });
  test('Kaffee + 1 Becher zurück: Karte erlaubt (Betrag über 0 €)', () => {
    assert.equal(at([line(kaffee, 1), retoure(3, 1)], 'card'), null);
  });
  test('Ohne Zahlart gewählt, 0 €: nur Karte ist gesperrt, kein Fehler vor der Wahl', () => {
    assert.equal(at([line(zirbe, 1), retoure(3, 1)], null), null);
  });
  console.log(`checkout-block: ${passed} Prüfungen bestanden`);
} finally {
  unregister();
}
