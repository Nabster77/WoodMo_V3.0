// WOODMO V3 (1.12.2026): Warteschlange ohne Störfaktoren.
// Auslöser: 30.11. FN – Kassenkonflikt blockierte die ganze Warteschlange (212 Einträge), BG – verlorene
// Cloud-Anmeldung, das Tablet hielt sich für online und lud nichts hoch. Nutzer: „Tu alle Störfaktoren raus.“
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const outbox = read('src/lib/outbox.ts');
const sync = read('src/hooks/useCloudSync.ts');
const pull = read('src/lib/cloudPull.ts');
const gate = read('src/components/CloudLoginGate.tsx');
const client = read('src/lib/supabaseClient.ts');

const upload = outbox.slice(outbox.indexOf('async function uploadQueuedBatch'), outbox.indexOf('export async function removeQueuedUnusedCashSession'));
// a) Kassenkonflikt hält nur die Kassenöffnung zurück, Verkäufe gehen hoch.
assert.ok(!/throw new Error\(`Kassenkonflikt/.test(upload), 'Kassenkonflikt darf die Warteschlange nicht mehr anhalten');
assert.ok(!/throw new Error\(`Zwei verschiedene lokale/.test(upload), 'zwei lokale Öffnungen dürfen die Verkäufe nicht anhalten');
assert.match(upload, /heldSessions\.set\(opening\.id/);
assert.match(upload, /entry\.table === 'pos_cash_sessions' && heldSessions\.has\(entry\.row\.id\)/, 'nur Kasseneinträge werden zurückgehalten');
// Schutz bleibt: unterschiedliche Generationen stoppen weiterhin.
assert.match(upload, /Unterschiedliche Buchungs-Generationen/);
// Zurückgehaltene Einträge verdrängen keine anderen: Paket erst nach dem Filtern.
assert.ok(upload.indexOf('const uploadable') < upload.indexOf('uploadable.slice(0, BATCH_SIZE)'));
assert.ok(!/getAll\(null, BATCH_SIZE\)/.test(upload), 'ganze Warteschlange lesen, nicht nur die ersten 100');
// h) Ein abgelehnter Eintrag blockiert nicht die anderen: Einzelübertragung bei Datenfehlern, Netz/Anmeldung stoppt.
assert.match(upload, /if \(!isRowDataError\(error\)\) throw error;/);
assert.match(upload, /rejected\.set\(/);
assert.match(outbox, /REJECT_RETRY_MS = 5 \* 60_000/);
// Gelöscht wird nur, was die Cloud bestätigt hat.
assert.match(upload, /ids\.has\(entry\.row\.id\)\) \{ deleteStore\.delete\(key\)/);
// d) Stand sichtbar.
assert.match(upload, /updateSyncStatus\(\{\s*pending, held/);

// e) Echte Bereitschaft: Server erreichbar UND angemeldet.
assert.match(sync, /export async function checkCloudState\(\)/);
assert.match(sync, /return data\.session \? 'ready' : 'no-login'/);
// f) Upload zuerst, Katalog danach; Reset-Abgleich bleibt vor jedem Upload.
const flush = sync.slice(sync.indexOf('const flush = useCallback'), sync.indexOf('const uploadNow = useCallback'));
assert.ok(flush.indexOf('uploadPendingChanges(') < flush.indexOf('await syncCatalog()'), 'Katalog erst nach dem Hochladen');
const now = sync.slice(sync.indexOf('const uploadNow = useCallback'), sync.indexOf('const pauseSyncForRestore'));
assert.ok(now.indexOf('fetchLatestBookingReset()') < now.indexOf('await flushOutbox()'), 'Reset-Abgleich vor dem Hochladen');
// g) Auslöser: nach jeder Buchung, Rückkehr in die App, Anmeldung, regelmäßig solange etwas wartet.
assert.match(sync, /enqueueEntries\(entries\)\n\s*\.then\(\(\) => uploadNow\(\)\)/);
assert.match(sync, /visibilitychange/);
assert.match(sync, /onAuthStateChange/);
// Download-Fehler stoppen das Hochladen nicht.
const upc = sync.slice(sync.indexOf('async function uploadPendingChanges'), sync.indexOf('function withSyncTimeout'));
assert.ok(upc.indexOf('await flushOutbox()') < upc.indexOf('await pullCloudData()'));
// c) Schrittweiser Download nach Cloud-Eingang, Gesamtabruf nur beim Start / auf ausdrücklichen Wunsch.
assert.match(pull, /\.gte\('synced_at', sinceSyncedAt\)/);
assert.match(pull, /\.eq\('booking_generation', generation\)/);
assert.match(sync, /await pullBookings\(false, true\)/);
// b) Anmeldefenster sofort, wenn der Server erreichbar ist und die Erneuerung scheitert.
assert.ok(!/5 \* 60_000\)/.test(gate), 'kein 5-Minuten-Warten mehr');
assert.match(gate, /refreshSession\(\)/);
// Keine Cloud-Anfrage hängt ewig.
assert.match(client, /REQUEST_TIMEOUT_MS = 120_000/);
// i) Datenvolumen (Supabase-Sperre 1.12.): abgeschlossene Kassen nicht erneut laden, Update-Prüfung ohne Schnappschüsse,
//    nach erfolgreicher Prüfung kein 15-s-Abruf mehr.
assert.match(pull, /select\('id,closed:data->closed'\)/, 'erst kleine Kassenliste');
assert.match(pull, /if \(cloudClosed && knownClosed\.has\(id\)\) return false;/, 'bekannte abgeschlossene Kassen werden übersprungen');
assert.match(pull, /return refreshDue\(sessionRefreshedAt\.get\(id\), now\);/, 'bekannte offene Kassen nur alle 5 Minuten');
assert.match(sync, /knownClosedSessionIds: financialSnapshotRef\.current\.cashSessions\.filter\(\(s\) => s\.closed\)/);
const reg = read('src/lib/registerStatus.ts');
assert.match(reg, /fetchRegisterSessions\(/, 'Update-Prüfung lädt nur Statusfelder');
assert.ok(!/fetchCashSessions/.test(reg));
const regFn = pull.slice(pull.indexOf('export async function fetchRegisterSessions'));
assert.ok(!/select\('data'\)|data->dailyCloseSnapshot[,']/.test(regFn.slice(0, regFn.indexOf('.eq('))), 'kein Schnappschuss im Statusabruf');
const app = read('src/App.tsx');
assert.match(app, /navigator\.onLine && !checkedOk\) check\(\)/, 'Kassenprüfung im Update-Fenster nur bis zum Erfolg');
// j) 3.47: Konfliktprüfung im Upload lädt nur Statusfelder der Kassen, nicht die ganze offene Kasse.
assert.ok(!/select\('id,location,data'\)|select\('id,data'\)/.test(upload), 'keine ganzen Kassen im Upload-Durchlauf');
assert.match(outbox, /SESSION_STATUS_SELECT = 'id,location,closed:data->closed/);
// k) 3.47: Katalog ohne lokale Änderung höchstens alle 5 Minuten; Hochladen lokaler Änderungen bleibt sofort.
const engineSrc = read('src/lib/catalogEngine.ts');
assert.match(engineSrc, /if \(!Object\.keys\(state\.pending\)\.length && !refreshDue\(lastCloudFetchAt\)\) return true;/);
assert.match(read('src/App.tsx'), /forceFreshSync\(\); \/\/ 3\.47/, '„Sync Cloud“ lädt frisch');
const throttle = await import('../src/lib/syncThrottle.ts').catch(() => null);
if (throttle) {
  const t0 = 1_000_000;
  assert.equal(throttle.refreshDue(undefined, t0), true);
  assert.equal(throttle.refreshDue(t0, t0 + 60_000), false);
  assert.equal(throttle.refreshDue(t0, t0 + 5 * 60_000), true);
  throttle.forceFreshSync(t0 + 1);
  assert.equal(throttle.refreshDue(t0, t0 + 2), true, 'manuell erzwingt');
}
console.log('Upload robust: Kassenkonflikt hält nur die Kasse zurück, Einzelablehnung, echte Bereitschaft, Upload zuerst, schrittweiser Download, sofortige Anmeldung, sparsame Kassenabrufe – OK');
