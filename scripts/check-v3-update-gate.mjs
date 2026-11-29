import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoUpdateAllowed, dayChanged, dayKey, midnightActive } from '../src/lib/updateGate.ts';

const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min, 0).getTime();

// Mitternacht: 23:59 gleicher Tag, 00:00 neuer Tag.
assert.equal(dayChanged(dayKey(at(2026, 11, 29, 20, 0)), at(2026, 11, 29, 23, 59)).changed, false);
assert.equal(dayChanged(dayKey(at(2026, 11, 29, 20, 0)), at(2026, 11, 30, 0, 0)).changed, true);
assert.equal(dayChanged(null, at(2026, 11, 30, 0, 0)).changed, false, 'erster Start: kein Mitternachtsereignis');
// App war über Nacht aus: Tag hat gewechselt, Merker wird gesetzt.
assert.equal(dayChanged('2026-11-27', at(2026, 11, 29, 9, 0)).changed, true);
// Jahreswechsel
assert.equal(dayChanged('2026-12-31', at(2027, 1, 1, 0, 0)).changed, true);

// Merker gilt 20 h, nicht in der Zukunft.
const passed = at(2026, 11, 30, 0, 0);
assert.equal(midnightActive(passed, at(2026, 11, 30, 0, 1)), true);
assert.equal(midnightActive(passed, at(2026, 11, 30, 12, 0)), true);
assert.equal(midnightActive(passed, at(2026, 11, 30, 20, 1)), false);
assert.equal(midnightActive(null, passed), false);

const base = { registersChecked: true, allClosed: false, openLocalSession: true, midnightPassed: false };
// Mitarbeiter hat die Kasse offen, Update wartet.
assert.equal(autoUpdateAllowed(base), false);
// Tagesabschluss gemacht (alle Kassen zu).
assert.equal(autoUpdateAllowed({ ...base, allClosed: true }), true);
// Tagesabschluss auf diesem Gerät (keine offene Sitzung mehr), andere Kasse evtl. offen.
assert.equal(autoUpdateAllowed({ ...base, openLocalSession: false }), true);
// Mitternacht, Kasse bleibt offen.
assert.equal(autoUpdateAllowed({ ...base, midnightPassed: true }), true);
// Cloud-Status nicht prüfbar: nie.
assert.equal(autoUpdateAllowed({ ...base, registersChecked: false, allClosed: true, midnightPassed: true }), false);

// Verdrahtung in App.tsx
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
assert.match(app, /autoUpdateAllowed\(\{/);
assert.match(app, /midnightRef\.current\(\)/);
assert.match(app, /if \(!updateSafeView \|\| currentStaff \|\| testMode\) return;/, 'nie bei angemeldetem Mitarbeiter');
assert.match(app, /onAfterClose=/, 'automatische Abmeldung nach Tagesabschluss');
console.log('update-gate: ok');
const gate = await import('../src/lib/updateGate.ts');
await assert.rejects(gate.withUpdateTimeout(new Promise(() => undefined), 20, 'Test'), /dauert zu lange/);
assert.equal(await gate.withUpdateTimeout(Promise.resolve(5), 1000, 'Test'), 5);
assert.equal((app.match(/withUpdateTimeout\(/g) ?? []).length, 3, 'prepare, sync, finish haben ein Zeitlimit');
assert.match(readFileSync(new URL('../src/lib/supabaseClient.ts', import.meta.url), 'utf8'), /withLockTimeout/);
assert.match(app, /Testmodus aktiv: Das Update wird im aktiven Modus installiert/, 'Testmodus: Meldung statt endlosem Prüfen');
const viteCfg = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
assert.match(viteCfg, /name: 'WOODMO Kassen-App Version 3\.0',/, 'Literal bleibt (Test-Build ersetzt es)');
assert.doesNotMatch(viteCfg, /withVersionName/);
assert.match(app, /data-testid="app-version">V\{APP_VERSION\}/, 'Version klein unter Kasse');
assert.match(app, /document\.title = `WOODMO Kassen-App Version \$\{APP_VERSION\}`/);
assert.match(app, /Nach dem Abmelden direkt zur Startseite/, 'Abmelden springt zur Startseite');
const mobile = readFileSync(new URL('../src/components/Mobile/MobileApp.tsx', import.meta.url), 'utf8');
assert.match(mobile, /type="date"/, 'Mobile Übersicht: Kalenderfeld');
assert.match(mobile, /s\.recent\.slice\(0, 3\)/, 'Mobile Übersicht: letzte 3 Verkäufe');
assert.match(mobile, /<details/, 'Mobile Übersicht: Rest im Aufklappmenü');
