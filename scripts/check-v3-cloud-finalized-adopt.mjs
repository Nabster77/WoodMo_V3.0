// 3.47.9: Gerät hat eine Kasse lokal offen (z. B. Anmeldung eingetragen), ein anderes Gerät hat sie
// in der Cloud abgeschlossen. Das Gerät muss den Abschluss übernehmen; Lokales wird gesichert.
import assert from 'node:assert/strict';
import { adoptCloudFinalized, isCloudFinalized } from '../src/lib/cloudFinalizedAdopt.ts';
import { buildDayOverview } from '../src/lib/dayOverview.ts';

const t = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
// Die Tagesansicht vergleicht mit „heute“ (Date.now). Damit der Test an jedem Tag gleich läuft,
// wird die Uhr fest auf den 08.12.2026, 21:00 gestellt (Fehler im Nachtlauf 09.12.: Test hing vom Datum ab).
Date.now = () => t(8, 21, 0);
const base = { location: 'Bregenz', date: '2026-12-07', entries: [], corrections: [], openingBalance: 600.5, discarded: false };
const cloudOld = {
  ...base, id: 'old', openedAt: t(7, 10, 29), closed: true, closedAt: t(8, 10, 8),
  dailyCloseReceiptNumber: 26, dailyCloseFinalizedAt: t(8, 10, 8),
  activities: [{ id: 'a1', type: 'login', staffId: 'caro', staffName: 'Caro', timestamp: t(7, 11, 7) }],
  staffLoginIntervals: [{ id: 'i1', staffId: 'caro', staffName: 'Caro', loginAt: t(7, 11, 7), logoutAt: t(8, 10, 7) }],
};
// Lokal (PC): noch offen, plus eigene Anmeldung, die die Cloud nicht kennt.
const pcOld = {
  ...base, id: 'old', openedAt: t(7, 10, 29), closed: false,
  activities: [...cloudOld.activities, { id: 'pc-login', type: 'login', staffId: 'admin', staffName: 'Admin', timestamp: t(8, 9, 0) }],
  staffLoginIntervals: [{ id: 'i1', staffId: 'caro', staffName: 'Caro', loginAt: t(7, 11, 7) },
    { id: 'pc-i', staffId: 'admin', staffName: 'Admin', loginAt: t(8, 9, 0) }],
};
const today = { ...base, id: 'new', date: '2026-12-08', openedAt: t(8, 10, 9), closed: false, openingBalance: 450 };
const tx = (id, s, ts) => ({ id, location: 'Bregenz', cashSessionId: s, timestamp: ts, paymentMethod: 'cash', total: 5 });
const txs = [tx('y1', 'old', t(7, 12, 0)), tx('y2', 'old', t(7, 20, 55)), tx('n1', 'new', t(8, 11, 0))];

assert.equal(isCloudFinalized(cloudOld), true);
assert.equal(isCloudFinalized({ ...cloudOld, dailyCloseReceiptNumber: undefined, dailyCloseFinalizedAt: undefined }), false);

// Vorher (Fehlerbild): lokal offene Kasse zählt gestrige Buchungen heute mit.
const before = buildDayOverview([pcOld, today], txs, '2026-12-08', 'Bregenz');
assert.equal(before.transactions.length, 3, 'Fehlerbild nachgestellt');

const result = adoptCloudFinalized(pcOld, cloudOld, 123);
assert.ok(result);
assert.equal(result.session, cloudOld, 'Cloud-Objekt unverändert übernommen (kein erneuter Upload)');
assert.deepEqual(result.leftover.activities.map((a) => a.id), ['pc-login']);
assert.deepEqual(result.leftover.staffLoginIntervals.map((i) => i.id), ['pc-i']);
assert.equal(result.leftover.entries.length, 0);

const after = buildDayOverview([result.session, today], txs, '2026-12-08', 'Bregenz');
assert.equal(after.transactions.length, 1, 'nach Übernahme nur die heutige Buchung');

// Nicht anfassen: lokal schon abgeschlossen, Cloud nur ohne Abschluss, andere ID.
assert.equal(adoptCloudFinalized({ ...pcOld, closed: true }, cloudOld), null);
assert.equal(adoptCloudFinalized(pcOld, { ...cloudOld, closed: false }), null);
assert.equal(adoptCloudFinalized(pcOld, { ...cloudOld, id: 'x' }), null);
// Nichts Lokales offen -> keine Sicherung.
assert.equal(adoptCloudFinalized({ ...cloudOld, closed: false, closedAt: undefined }, cloudOld).leftover, null);
// Lokale Einlage, die die Cloud nicht kennt, wird gesichert (nicht verworfen).
const withEntry = { ...pcOld, entries: [{ id: 'e9', type: 'deposit', amount: 20, reason: 'x', timestamp: t(8, 9, 30) }] };
assert.deepEqual(adoptCloudFinalized(withEntry, cloudOld).leftover.entries.map((e) => e.id), ['e9']);

console.log('V3-CLOUD-ABSCHLUSS: lokal offene, in der Cloud abgeschlossene Kasse wird übernommen; Lokales gesichert; Tagesinfo zählt Vortag nicht mehr mit.');
