// 13.12.: Journal-Filter (Suche nach Bar/Karte/Mitarbeiter/Artikel/Warengruppe, keine Sortierung, Standardwerte).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filterItemsForSearch, normalizeSearch, paymentSearchText, txLevelSearchText } from '../src/lib/journalSearch.ts';
import { compareJournalRows, compareJournalTransactions } from '../src/lib/journalOrdering.ts';

const cats = new Map([['d', 'Getränke'], ['s', 'Schnaps']]);
const item = (name, categoryId) => ({ name, categoryId, taxRate: 19 });
const tx = (employeeName, paymentMethod, items) => ({ timestamp: 1, employeeName, paymentMethod, items });
const dates = () => ['12.12.2026'];
const a = tx('Moritz', 'cash', [item('Glühwein', 'd'), item('Rum', 's')]);
const b = tx('Petra', 'card', [item('Aperol', 'd')]);

assert.match(paymentSearchText('cash'), /bar/);
assert.match(paymentSearchText('card'), /karte/);
assert.ok(txLevelSearchText(a, dates()).includes(normalizeSearch(' BAR ')));
assert.ok(!txLevelSearchText(b, dates()).includes('bar'));
const run = (q) => filterItemsForSearch([a, b], normalizeSearch(q), cats, dates);
assert.deepEqual(run('Bar').map((t) => t.items.length), [2, 1], 'Zahlart trifft den ganzen Bon, Karte-Bon bleibt unverändert (kein Treffer, Fallback)');
assert.equal(run('Moritz')[0].items.length, 2, 'Mitarbeiter: ganzer Bon');
assert.equal(run('Glühwein')[0].items.length, 1, 'Artikel: nur passende Position');
assert.equal(run('Getränke')[0].items.length, 1, 'Warengruppe: nur passende Positionen');
assert.equal(run('')[0], a, 'ohne Suche unverändert');

// keine Sortierung: Reihenfolge bleibt
const rows = [{ name: 'B', total: 1, count: 1 }, { name: 'A', total: 9, count: 9 }];
assert.deepEqual([...rows].sort((x, y) => compareJournalRows(x, y, 'none')).map((r) => r.name), ['B', 'A']);
const txs = [{ timestamp: 5, total: 1 }, { timestamp: 9, total: 9 }];
assert.deepEqual([...txs].sort((x, y) => compareJournalTransactions(x, y, 'none')).map((r) => r.timestamp), [5, 9]);

const screen = readFileSync('src/components/Journal/JournalScreen.tsx', 'utf8');
assert.ok(screen.includes("journalSort: 'none'"), 'Standard: keine Sortierung');
assert.ok(screen.includes("label: 'Kassenübersicht'"), 'Standard-Auswertung Kassenübersicht');
assert.ok(!screen.includes("label: 'MwSt-Klassen'") && !screen.includes('>OK</button>'), 'MwSt-Klassen und OK-Button entfernt');
assert.ok(!screen.includes('Einzelner Tag') && screen.includes('resetFilter'), 'Einzelner Tag entfernt, Reset vorhanden');
assert.ok(!screen.includes('Keyboard') && (screen.match(/Kalender öffnen/g) ?? []).length === 1, 'ein Kalender-Button je Datumsfeld');
console.log('journal-filter ok');
