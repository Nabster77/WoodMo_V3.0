import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const vite = read('vite.config.ts');
const app = read('src/App.tsx');
const home = read('src/components/WoodmoHome.tsx');
const setup = read('src/components/DeviceSetupDialog.tsx');
const dialog = read('src/components/InitialSyncDialog.tsx');
const check = read('src/lib/startupDataCheck.ts');

assert.match(vite, /registerType: 'prompt'/);
assert.match(vite, /skipWaiting: false/);
assert.match(vite, /clientsClaim: false/);
assert.match(vite, /navigateFallback: `\$\{base\}index\.html`/);
assert.match(vite, /woodmo-update-approval-v1/);
assert.match(vite, /WOODMO_APPROVED_UPDATE/);
assert.match(app, /void publishedUpdate\(\)\.then/);
assert.match(app, /await preparePublishedUpdate\(candidate\)/);
assert.match(app, /const result = await syncNow\(true\)/);
assert.match(app, /await activatePublishedUpdate\(candidate\)/);
assert.match(dialog, /Jetzt installieren/);
assert.match(dialog, /Cloud-Synchronisierung erfolgreich/);
assert.match(dialog, /Bestätigen und App neu starten/);
assert.doesNotMatch(check, /setItem|saveJSON|flushOutbox|syncNow|upsert|\.clear\(/);
assert.match(home, /Kassen-App Version \{APP_VERSION\}/);
assert.match(vite, /fileName: 'version\.json'/);
assert.match(vite, /name: 'WOODMO Kassen-App Version 3\.0'/);

// Live tablets on 3.33 have no approval step: the first switch must still install and reload once.
assert.match(vite, /woodmoGuardMarker/);
assert.match(vite, /if \(!await woodmoActiveIsGuarded\(\)\) \{\s*woodmoLegacySwitch = true;\s*await self\.skipWaiting\(\);/, '3.33 und altes Kennzeichen: automatischer Wechsel');
assert.match(vite, /WOODMO_GUARD_PING[\s\S]*?postMessage\('WOODMO_GUARD_OK'\)/, 'neue Dienste antworten auf die Abfrage');
assert.match(vite, /cache\.put\(woodmoGuardMarker[\s\S]*?if \(!woodmoLegacySwitch\) return;[\s\S]*?client\.navigate\(client\.url\)/);
// Versionsnummer kommt aus der PR-Nummer (3.<PR>); nur für Zwischenstände (z. B. 3.47.1) darf releaseNotes.json sie fest vorgeben.
const releaseVersion = JSON.parse(read('src/releaseNotes.json')).version;
assert.ok(releaseVersion === undefined || /^3\.\d+(\.\d+)?$/.test(releaseVersion), 'Feste Versionsnummer nur im Format 3.<PR> oder 3.<PR>.<n>');

console.log('UPDATES: Hintergrundprüfung, bestätigte Aktivierung und Cloud-Abgleich geprüft.');
// Gespeicherter Ordner wird verwendet (23.11.); nur ohne/fehlenden Ordner kommt die Abfrage.
assert.match(app, /if \(readDeviceSetup\(\)\?\.archiveMode === 'folder' && await archiveFolderStatus\(\) !== 'missing'\)/);
assert.match(read('src/components/DeviceSetupDialog.tsx'), /\{selection \? 'Bestätigen' : 'Ordner wählen'\}/, 'eine Schaltfläche: Ordner wählen -> Bestätigen');
assert.match(app, /setInitialSetupPending\(true\);\s*if \(canOpenSetup\) setUpdatePhase\('folder'\);/);
assert.match(app, /await activatePublishedUpdate\(candidate\);\s*\}\)\(\), 180_000, 'Die Aktivierung'\);\s*setInitialSetupPending\(false\);/);
assert.match(app, /if \(updatePhase === 'folder'\) setUpdatePhase\('prepared'\);/, 'Abbrechen kehrt nur zurück');
// Manueller PDF-Export nennt immer den Speicherort.
const pdfFile = read('src/lib/journalPdfFile.ts');
assert.match(pdfFile, /alert\('PDF gespeichert:\\n' \+ savedAt\)/);
assert.match(pdfFile, /\[folder\.name, archiveRootName\(archiveDate\(data\)\), \.\.\.archiveSubfolders\(data\), saved\]\.join\(' › '\)/);
// Update wartet: Hintergrund-Erkennung, „Später installieren“, Update-Knopf auf dem Startbildschirm.
assert.match(app, /window\.setInterval\(check, 15 \* 60_000\)/);
assert.match(app, /addEventListener\('visibilitychange', check\)/);
assert.match(app, /onDismiss=\{\(\) => \{ (?:updateCancelled\.current = true; )?autoUpdate\.current = false; updateDeferred\.current = true; if \(updatePhase === .offer.\) remindLater\(\); setUpdatePhase\(null\); \}\}/);
// Ein Tipp: „Jetzt installieren“ läuft selbst bis zum Neustart (23.11.), nur auf dem Startbildschirm ohne Mitarbeiter.
assert.match(app, /onPrepare=\{\(\) => \{ autoUpdate\.current = true; void prepareUpdate\(\); \}\}/);
assert.match(app, /if \(!updateSafeView \|\| currentStaff\) \{ autoUpdate\.current = false; return; \}/);
assert.match(app, /const updateSafeView = homeVisible \|\| tab === 'pos';/, 'Update-Ansicht: Startseite oder Kasse ohne Anmeldung');
assert.match(app, /updateSafeView && !currentStaff && updatePhase/, 'Dialog nie bei angemeldetem Mitarbeiter (Kassenvorgang)');
assert.match(app, /updateWaiting=\{candidate\?\.version\}/);
assert.match(home, /'● Update wartet' : 'Update'/);
assert.match(dialog, /'Später'/);
assert.match(dialog, /label: 'Jetzt installieren'/);
assert.match(dialog, /Installiert: <strong>Version \{installedVersion\}/);
assert.match(read('src/lib/appVersion.ts'), /export async function preflightPublishedUpdate[\s\S]*?await preparePublishedUpdate\(candidate\);\s*return true;\s*\} catch \{\s*return false;/);
