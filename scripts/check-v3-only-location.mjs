// 3.47.9: Artikel nur an einem Standort (Tablet/PC und Handykasse).
import assert from 'node:assert/strict';
import { soldAt } from '../src/lib/productLocation.ts';
import { resolveLines, soldAtLocation } from '../supabase/functions/woodmo-v3-mobile/checkout.ts';

const deal = { id: 'deal', name: 'Glühwein-Deal', categoryId: 'c', taxClass: 'standard', available: true, sortOrder: 0, hasShot: false,
  prices: { Friedrichshafen: 5, Bregenz: 0 }, pfand: { Friedrichshafen: 0, Bregenz: 0 }, onlyLocation: 'Friedrichshafen' };
const tea = { ...deal, id: 'tea', name: 'Tee', onlyLocation: undefined, prices: { Friedrichshafen: 3, Bregenz: 3.5 } };

for (const f of [soldAt, soldAtLocation]) {
  assert.equal(f(deal, 'Friedrichshafen'), true);
  assert.equal(f(deal, 'Bregenz'), false);
  assert.equal(f(tea, 'Bregenz'), true);
  assert.equal(f(tea, 'Friedrichshafen'), true);
}
const products = new Map([[deal.id, deal], [tea.id, tea]]);
assert.equal(resolveLines([{ productId: 'deal', quantity: 1, shots: [] }], products, [], 'Friedrichshafen')[0].unitPrice, 5);
assert.throws(() => resolveLines([{ productId: 'deal', quantity: 1, shots: [] }], products, [], 'Bregenz'), /nicht \(mehr\) verfügbar/);
assert.equal(resolveLines([{ productId: 'tea', quantity: 1, shots: [] }], products, [], 'Bregenz')[0].unitPrice, 3.5);
console.log('V3-NUR-STANDORT: Artikel nur in Friedrichshafen – Tablet-Filter und Handy-Buchung sperren Bregenz.');
