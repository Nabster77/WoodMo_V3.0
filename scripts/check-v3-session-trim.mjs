import assert from 'node:assert/strict';
import { selectSessionsToKeep } from '../src/lib/historyTrim.ts';

const NOW = Date.parse('2026-12-07T10:00:00+01:00');
const DAY = 86_400_000;
const pad = 'x'.repeat(100_000);
const base = (id, openedAt, extra = {}) => ({ id, location: 'Bregenz', date: '2026-12-01', openedAt, closed: false, openingBalance: 100, entries: [], corrections: [], activities: [{ pad }], ...extra });
const finalSession = (id, daysAgo) => {
  const t = NOW - daysAgo * DAY;
  return base(id, t - 3_600_000, { closed: true, closedAt: t, dailyCloseSnapshot: {}, dailyCloseReceiptNumber: 1, dailyCloseFinalizedAt: t });
};

// Klein: nichts wird entfernt.
const small = [base('o', NOW - 1000)];
assert.equal(selectSessionsToKeep(small, NOW), small);

// Viele alte, endgültig geschlossene Kassen + eine offene + eine nicht endgültig geschlossene + junge Kassen.
const old = Array.from({ length: 30 }, (_, i) => finalSession('old' + i, 10 + i));
const open = base('open', NOW - 5 * DAY); // offen und alt: bleibt
const closedNotFinal = base('cnf', NOW - 8 * DAY, { closed: true, closedAt: NOW - 8 * DAY }); // ohne Abschluss: bleibt
const recentFinal = finalSession('recent', 1); // jünger als 3 Tage: bleibt
const noStamp = { id: 'nostamp', location: 'Bregenz', closed: true, dailyCloseSnapshot: {}, dailyCloseReceiptNumber: 2, dailyCloseFinalizedAt: 1 }; // ohne openedAt: bleibt
const all = [...old, open, closedNotFinal, recentFinal, noStamp];
const kept = selectSessionsToKeep(all, NOW);
const ids = new Set(kept.map((s) => s.id));
for (const id of ['open', 'cnf', 'recent', 'nostamp']) assert.ok(ids.has(id), id + ' muss bleiben');
assert.ok(kept.length < all.length, 'alte Kassen werden entfernt');
assert.ok(JSON.stringify(kept).length <= 1_200_000 + 300_000, 'Größe nahe am Ziel');
// Es werden nur die ältesten entfernt: die jüngste alte Kasse bleibt länger als die älteste.
const oldKept = old.filter((s) => ids.has(s.id));
const oldDropped = old.filter((s) => !ids.has(s.id));
assert.ok(oldDropped.length > 0, 'ältere Kassen fallen weg');
for (const s of oldDropped) for (const k of oldKept) assert.ok(s.closedAt < k.closedAt, 'nur die ältesten fallen weg');
// Reihenfolge der behaltenen bleibt.
assert.deepEqual(kept.map((s) => s.id), all.filter((s) => ids.has(s.id)).map((s) => s.id));

// Alles geschützt: nichts wird entfernt, auch über dem Auslöser.
const protectedOnly = Array.from({ length: 25 }, (_, i) => base('p' + i, NOW - i * 1000));
assert.equal(selectSessionsToKeep(protectedOnly, NOW), protectedOnly);

import { readFileSync } from 'node:fs';
const store = readFileSync(new URL('../src/hooks/useStore.ts', import.meta.url), 'utf8');
assert.match(store, /saveJSON\(STORAGE_KEYS\.cashSessions, selectSessionsToKeep\(cashSessions, now\)\)/, 'useStore speichert gekürzte Kassensitzungen');
assert.match(store, /selectSessionsToKeep\(cashSessions, now, 0, 0, 1\)/, 'Notfall-Kürzung der Kassensitzungen bei vollem Speicher');
assert.match(store, /selectTransactionsToKeep\(transactions, cashSessions, NO_PENDING, now, 0, 0\)/, 'Notfall-Kürzung der Buchungen bei vollem Speicher');
// Notfall: nur heute behalten, offene immer.
{
  const em = selectSessionsToKeep(all, NOW, 0, 0, 1);
  const emIds = new Set(em.map((s) => s.id));
  for (const id of ['open', 'cnf', 'nostamp']) assert.ok(emIds.has(id), id + ' bleibt auch im Notfall');
  assert.ok(!emIds.has('recent'), 'Notfall: abgeschlossene Kasse von gestern fällt aus der lokalen Kopie');
  assert.ok(old.every((s) => !emIds.has(s.id)), 'Notfall: alle alten abgeschlossenen Kassen fallen weg');
}
console.log('check-v3-session-trim: ok');
