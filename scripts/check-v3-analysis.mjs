// 13.12.: Tages-/Wochen-/Monats-/Jahresanalyse: Summen müssen zum Journal passen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeAnalysis } from '../src/lib/journalAnalysis.ts';

const mk = (id, location, timestamp, price, paymentMethod = 'cash') => ({ id, location, timestamp, subtotal: price, total: price + 3, totalPfand: 3, totalNet: 0, totalTax: 0, taxByRate: {}, paymentMethod,
  items: [{ name: 'Glühwein', price, quantity: 1, pfand: 3, categoryId: 'c', taxRate: 19, taxAmount: 0, netPrice: 0 }] });
const d = (day, h, m = 0) => new Date(2026, 11, day, h, m).getTime();
const tx = [mk('a', 'Bregenz', d(3, 18), 4.5), mk('b', 'Bregenz', d(3, 18, 1), 4.5, 'card'), mk('c', 'Friedrichshafen', d(8, 12), 9), mk('d', 'Bregenz', d(13, 10), 6), mk('e', 'Bregenz', d(1, 10), 5)];
const st = [{ id: 's', originalTransactionId: 'a', location: 'Bregenz', paymentMethod: 'cash', grossAmount: 7.5, timestamp: d(8, 9), cashSessionId: 'x', employeeId: 'e', employeeName: 't', reason: 'r', originalSnapshot: tx[0] }];
const cats = [{ id: 'c', name: 'Getränke' }];
const run = (kind, day, loc = 'all') => computeAnalysis(tx, st, cats, kind, d(day, 12), loc);

for (const loc of ['all', 'Bregenz', 'Friedrichshafen']) {
  const days = Array.from({ length: 13 }, (_, i) => run('day', i + 1, loc).revenue).reduce((x, y) => x + y, 0);
  assert.equal(Math.round(days * 100), Math.round(run('month', 13, loc).revenue * 100), `Tage = Monat (${loc})`);
  assert.equal(run('month', 13, loc).revenue, run('year', 13, loc).revenue, `Monat = Jahr (${loc})`);
  for (const k of ['day', 'week', 'month', 'year']) assert.ok(run(k, 13, loc).bucketsMatchTotal, `${k} Abschnitte = Gesamt (${loc})`);
}
assert.equal(run('month', 13).revenue, 24.5);
assert.equal(run('week', 13).revenue, 10.5);
assert.equal(run('week', 13).bucketCount, 7);
assert.equal(run('year', 13).bucketCount, 12);
assert.equal(run('day', 13).bucketCount, 24);
assert.equal(computeAnalysis(tx, st, cats, 'month', new Date(2026, 1, 10).getTime(), 'all').bucketCount, 28);
assert.equal(run('month', 13, 'Bregenz').revenue + run('month', 13, 'Friedrichshafen').revenue, run('month', 13).revenue);
assert.equal(run('day', 3).avgGapSeconds, 60);

const dlg = readFileSync(new URL('../src/components/Journal/AnalysisDialog.tsx', import.meta.url), 'utf8');
assert.match(dlg, /nur Auswertung, es wird nichts verändert/);
for (const t of ['Balken','Linie','Kreis','aria-expanded','LOCATION_COLORS']) assert.match(dlg, new RegExp(t));
const screen = readFileSync(new URL('../src/components/Journal/JournalScreen.tsx', import.meta.url), 'utf8');
for (const l of ['Tagesanalyse', 'Wochenanalyse', 'Monatsanalyse', 'Jahresanalyse']) assert.match(screen, new RegExp(l));
assert.match(screen, /reine Pfand-Bons/); assert.match(screen, /Tag ihrer Eröffnung/);
console.log('analysis ok');
