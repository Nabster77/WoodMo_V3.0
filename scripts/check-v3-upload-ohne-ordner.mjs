// WOODMO V3 (30.11.2026): Der Upload der Warteschlange darf nie auf das Ordner-Backup warten,
// und die Erstübertragung bestehender Daten (Backfill) schreibt keine Tausende Dateien in den Ordner.
// Auslöser: Tablet nach Reset, 3000+ Einträge in der Warteschlange, Upload blockiert hinter dem Dateischreiben.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const outbox = readFileSync(new URL('../src/lib/outbox.ts', import.meta.url), 'utf8');
const sync = readFileSync(new URL('../src/hooks/useCloudSync.ts', import.meta.url), 'utf8');

const batch = outbox.slice(outbox.indexOf('async function uploadQueuedBatch'));
const upload = batch.slice(0, batch.indexOf('latestByTable'));
assert.ok(!/mirrorPendingEntries/.test(upload), 'uploadQueuedBatch darf nicht auf mirrorPendingEntries warten');

const enqueue = outbox.slice(outbox.indexOf('export async function enqueueEntries'), outbox.indexOf('async function mirrorPendingEntries'));
assert.ok(/mirror\?: boolean/.test(enqueue) && /options\.mirror === false/.test(enqueue), 'enqueueEntries braucht die Option mirror: false');
assert.ok(/mirrorPendingEntries\(entries\.filter/.test(enqueue), 'normale Buchungen werden weiter in den Ordner gesichert');

assert.ok(/enqueueEntries\(everything, \{ mirror: false \}\)/.test(sync), 'Backfill darf nicht in den Ordner spiegeln');
assert.ok(/enqueueEntries\(entries\)\n/.test(sync), 'neue Buchungen werden weiter normal gesichert');
console.log('Upload ohne Ordner: OK');
