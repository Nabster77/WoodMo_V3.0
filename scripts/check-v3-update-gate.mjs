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
const idle = await import('../src/lib/idleGuard.ts');
assert.equal(idle.idleReached(0, 2 * 3600_000, idle.IDLE_MS), true, 'exakt 2 h = inaktiv');
assert.equal(idle.idleReached(0, 2 * 3600_000 - 1, idle.IDLE_MS), false, 'knapp unter 2 h = aktiv');
assert.equal(idle.idleReached(1000, 500, idle.IDLE_MS), false, 'Uhr rückwärts: nie inaktiv');
assert.equal(idle.isTestBuild('3.46-test-x'), true); assert.equal(idle.isTestBuild('3.43'), false);
assert.equal(idle.idleThresholdMs('3.43'), idle.IDLE_MS, 'Live: immer 2 Stunden');
assert.match(app, /idleReached\(lastActivityAt\(\)/, 'Mitternacht nur bei echter Inaktivität');
assert.match(app, /isTestBuild\(APP_VERSION\) && <IdleTestPanel/, 'Testschalter nur im Testserver');
assert.match(app, /Update erfolgreich durchgeführt/);
assert.doesNotMatch(app.slice(app.indexOf("'pair_heartbeat'"), app.indexOf("'pair_heartbeat'") + 300), /markActivity/, 'Heartbeat zählt nicht als Bedienung');
assert.match(mobile, /data-testid="mobile-ended"/, 'Beenden: neutrale Abschlussseite');
assert.match(mobile, /window\.close\(\)/);
assert.match(app, /noteActivityAt\(result\.phone_active_at\)/, 'Handy-Bedienung zählt am Tablet');
assert.match(mobile, /active_ago_ms/, 'Handy meldet seine Bedienung');
assert.match(readFileSync(new URL('../src/components/Mobile/HandyKasse.tsx', import.meta.url), 'utf8'), /\[5, 10, 20, 50, 100\]\.map/, 'Handykasse: Schnellauswahl Gegeben ohne freies Feld');
assert.match(app, /readPendingOutbox\(\)\.then\(\(queued\) =>[\s\S]{0,700}runIdleRoutine\(\)/, 'Abmeldung/Update erst nach leerer Warteschlange');
assert.doesNotMatch(app.slice(app.indexOf('const runIdleRoutine'), app.indexOf('// Echte Bedienung')), /clearOutbox|closeDay|dailyClose|finalizeDaily/i, 'Routine: kein Tagesabschluss, keine Warteschlange leeren');
const win = await import('../src/lib/windowSync.ts');
const otherWin = await import('../src/lib/windowSync.ts?anderes-fenster');
assert.equal(typeof win.closeOtherWindows, 'function');
{
  // Zwei „Fenster“: B (frei) wird geschlossen, C (angemeldet) meldet busy.
  let closedB = false;
  const offB = otherWin.listenForWindowClose((_from, _me) => false, () => { closedB = true; });
  const offC = otherWin.listenForWindowClose(() => true, () => { throw new Error('angemeldetes Fenster darf nicht geschlossen werden'); });
  const result = await win.closeOtherWindows(300);
  assert.equal(closedB, true, 'freies Fenster wird beendet');
  assert.equal(result.busy, true, 'angemeldetes Fenster meldet busy');
  offB(); offC();
  const none = await win.closeOtherWindows(100);
  assert.equal(none.busy, false, 'ohne andere Fenster: nicht busy');
}
assert.match(app, /closeOtherWindows\(\)\)\.busy/, 'Update beendet andere Fenster vor der Vorbereitung');
// 29.11.: Handy-Kopplung bleibt bei Sperre/App-Wechsel/Update-Neuladen bestehen
assert.doesNotMatch(mobile, /unpairPhoneOnClose|addEventListener\('pagehide'/, 'Handy beendet die Kopplung nicht mehr beim Schließen oder Sperren');
assert.match(mobile, /localStorage\.setItem\(key, text\)/, 'Kopplung zusätzlich dauerhaft gespeichert');
assert.doesNotMatch(app, /revokePairingsOnClose|callMobileAsTablet\('pair_revoke', \{ session_id: pairSessionId \}\)\.then\(\(\) => \{ setPhonePaired/, 'Neuladen der Kasse widerruft keine Kopplungen');

assert.match(app, /updateRunningRef\.current && me < from/, 'Zwei gleichzeitig startende Updates: nur ein Fenster gewinnt');
assert.match(app, /closingRef\.current = true/); assert.match(app, /currentStaff \|\| closingRef\.current\) return;\n    updateBusy\.current = true;\n    setUpdateError\(null\);\n    setUpdatePhase\('activating'\)/, 'Weichendes Fenster aktiviert kein Update');
// 29.11.: Wartendes Update meldet ruhenden Mitarbeiter automatisch ab
const idleSrc = readFileSync(new URL('../src/lib/idleGuard.ts', import.meta.url), 'utf8');
assert.match(idleSrc, /UPDATE_QUIET_MS = 60_000/);
assert.match(app, /logoutForUpdateRef\.current\(\);\n\s+setAutoInstallPending\(true\)/, 'Auto-Abmeldung startet danach den normalen Update-Ablauf');
assert.match(app, /idleReached\(lastActivityAt\(\), Date\.now\(\), UPDATE_QUIET_MS\)\) return;/, 'Abmeldung nur nach 1 Minute Ruhe');
assert.match(app, /if \(!currentStaff \|\| testMode \|\| !supabase\) return;/, 'nie im Testmodus');
{
  const block = app.slice(app.indexOf('const logoutForUpdate = () =>'), app.indexOf('const logoutForUpdateRef'));
  assert.doesNotMatch(block, /clearOutbox|closeDay|pair_revoke|dailyClose/, 'Auto-Abmeldung fasst Buchungen, Kasse, Kopplung nicht an');
}

// 6.12.: „Später“ blockiert jede automatische Installation dieser Version am selben Tag.
const laterNow = new Date(2026, 11, 6, 15, 0, 0).getTime();
assert.equal(gate.laterBlocksAutoInstall({ id: 'a|1', at: laterNow - 60_000 }, 'a|1', laterNow), true, 'Später: gleiche Version, gleicher Tag blockiert');
assert.equal(gate.laterBlocksAutoInstall({ id: 'a|1', at: laterNow - 60_000 }, 'b|2', laterNow), false, 'neue Version: nicht blockiert');
assert.equal(gate.laterBlocksAutoInstall({ id: 'a|1', at: laterNow - 24 * 3600_000 }, 'a|1', laterNow), false, 'nächster Tag: nicht mehr blockiert');
assert.equal(gate.laterBlocksAutoInstall(null, 'a|1', laterNow), false);
assert.match(app, /function remindLater\(\) \{\s*const c = candidateRef\.current;\s*setAutoInstallPending\(false\)/, 'Später löscht den gemerkten Auto-Start');
assert.match(app, /if \(offer && !updateLaterBlocks\(update\)\) setAutoInstallPending\(true\)/, 'Hintergrund-Check setzt nach Später keinen Auto-Start');
assert.match(app, /autoInstallPending && candidate && updateLaterBlocks\(candidate\)/, 'Auto-Start prüft Später');
