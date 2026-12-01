// Geräte-Diagnose (25.11.2026): Statusbericht, Fern-Einschalten und Befehle.
// Modus je Gerät: 'off' = komplett aus (kein Senden, kein Lauschen), 'ready' = nur Lebenszeichen und
// Warten auf „Einschalten“, 'on' = Statusbericht und Befehle. Einschalten ('on') und Befehle laufen
// nur über die Edge Function woodmo-v3-diagnostics mit Administrator- oder Verwaltungspasswort.
import { supabase } from './supabaseClient';
import { APP_VERSION } from './appVersion';
import { readPendingOutbox } from './outbox';
import { getSyncStatus } from './syncStatus';
import { describeArchiveFolder } from './journalPdfFile';
import { serveFileTransfers } from './fileTransfer';
import { getStorageProblem } from './storage';

export type DiagMode = 'off' | 'ready' | 'on';
export type DiagCommand = 'status' | 'update-check' | 'reload' | 'update-install';

export interface DiagContext {
  location: string | null;
  online: boolean;
  homeVisible: boolean;
  staffLoggedIn: boolean;
  lastBooking: { at: number; total: number } | null;
  updateWaiting: string | null;
  syncStatus: string;
}
export interface DiagRow {
  device_id: string;
  label: string;
  location: string | null;
  app_version: string | null;
  mode: DiagMode;
  report: Record<string, unknown> | null;
  reported_at: string | null;
  pending_command: DiagCommand | null;
  command_force: boolean | null;
  command_sent_at: string | null;
  command_result: string | null;
  command_result_at: string | null;
}
export interface DiagHandlers {
  /** done=false: Befehl bleibt liegen und wird später erneut versucht (z. B. Kasse in Benutzung). */
  run(command: DiagCommand, force: boolean): Promise<{ done: boolean; text: string }>;
}

export const DIAG_EVENT = 'woodmo-diag-changed';
const MODE_KEY = 'woodmo-diag-mode';
const ID_KEY = 'woodmo-diag-device';
const LABEL_KEY = 'woodmo-diag-label';
const ERR_KEY = 'woodmo-diag-errors';
export const DIAG_ONLINE_WINDOW_MS = 3 * 60 * 1000;

function readStore(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStore(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}
function notify(): void {
  try { window.dispatchEvent(new Event(DIAG_EVENT)); } catch { /* ignore */ }
}

export function getDiagMode(): DiagMode {
  const value = readStore(MODE_KEY);
  // 1.12.: Es gibt nur AN und AUS. AN ist Standard (auch ein früher gespeichertes BEREIT gilt als AN).
  // AUS gilt nur, wenn es ein Administrator ausdrücklich mit Passwort gesetzt hat.
  return value === 'off' ? 'off' : 'on';
}
function storeMode(mode: DiagMode): void {
  writeStore(MODE_KEY, mode);
  notify();
}
// ---- Umgebung (Live/Test) dauerhaft je Installation ----
const ENV_KEY = 'woodmo-device-env';
export interface DeviceEnvironment { env: 'live' | 'test'; supabaseUrl: string; updateSource: string; since: number }
function buildEnvironment(): DeviceEnvironment {
  const supabaseUrl = String(import.meta.env?.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
  const live = !/test/i.test(APP_VERSION);
  const base = typeof window === 'undefined' ? '' : window.location.origin + (import.meta.env?.BASE_URL ?? '/');
  return { env: live ? 'live' : 'test', supabaseUrl, updateSource: base, since: Date.now() };
}
/** Gespeicherte Zuordnung; beim ersten Start einmalig angelegt und danach bei Neustarts und Updates verwendet. */
export function getDeviceEnvironment(): DeviceEnvironment {
  const current = buildEnvironment();
  try {
    const stored = JSON.parse(readStore(ENV_KEY) ?? 'null') as DeviceEnvironment | null;
    if (stored && (stored.env === 'live' || stored.env === 'test') && stored.supabaseUrl) return stored;
  } catch { /* neu anlegen */ }
  writeStore(ENV_KEY, JSON.stringify(current));
  return current;
}
/** Passt die laufende App noch zur gespeicherten Umgebung? Sonst wird nicht in eine fremde Geräteliste registriert. */
export function environmentMismatch(): string | null {
  const stored = getDeviceEnvironment();
  const current = buildEnvironment();
  if (stored.supabaseUrl !== current.supabaseUrl) {
    return `Diese Installation gehört zu ${stored.env === 'live' ? 'Live' : 'Test'} (${stored.supabaseUrl}), die App spricht aber mit ${current.supabaseUrl}. Geräteregistrierung angehalten.`;
  }
  return null;
}

export function getDeviceId(): string {
  const existing = readStore(ID_KEY);
  if (existing && existing.length >= 8) return existing;
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  writeStore(ID_KEY, id);
  return id;
}
export function defaultDeviceLabel(): string {
  const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  return touch ? 'Tablet' : 'PC';
}
export function getDeviceLabel(): string {
  return (readStore(LABEL_KEY) ?? '').trim() || defaultDeviceLabel();
}
export function hasDeviceLabel(): boolean {
  return (readStore(LABEL_KEY) ?? '').trim().length > 0;
}
function cacheDeviceLabel(label: string): void {
  const next = label.trim().slice(0, 40);
  // Nur bei echter Änderung melden: sonst löst jede Meldung einen neuen Diagnose-Durchlauf aus (Endlosschleife).
  if ((readStore(LABEL_KEY) ?? '') === next) return;
  writeStore(LABEL_KEY, next);
  notify();
}
/** Umbenennen: zentral geprüft (Name darf nicht schon an ein anderes Gerät vergeben sein), dann lokal gemerkt. */
export async function setDeviceLabel(label: string): Promise<void> {
  const name = label.trim().slice(0, 40);
  if (!name) throw new Error('Bitte einen Gerätenamen eingeben.');
  if (!supabase) { cacheDeviceLabel(name); return; }
  await registerOwnDevice(null);
  const { data: rows, error: listError } = await supabase.from(TABLE).select('device_id,label');
  if (listError) throw new Error(listError.message);
  const id = getDeviceId();
  if (((rows ?? []) as NameRow[]).some((row) => row.device_id !== id && (row.label ?? '').trim().toLowerCase() === name.toLowerCase())) {
    throw new Error(`Der Name „${name}“ ist schon an ein anderes Gerät vergeben.`);
  }
  const { error } = await supabase.from(TABLE).update({ label: name }).eq('device_id', id);
  if (error) throw new Error(error.message);
  cacheDeviceLabel(name);
  if (registered) registered.label = name;
}

// ---- Letzte Fehler (ohne personenbezogene Daten, gekürzt) ----
function cleanMessage(raw: unknown): string {
  return String(raw ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[mail]').replace(/\s+/g, ' ').trim().slice(0, 140);
}
function pushError(raw: unknown): void {
  const message = cleanMessage(raw);
  if (!message) return;
  let list: { at: number; msg: string }[] = [];
  try { list = JSON.parse(readStore(ERR_KEY) ?? '[]') as { at: number; msg: string }[]; } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  list.push({ at: Date.now(), msg: message });
  writeStore(ERR_KEY, JSON.stringify(list.slice(-5)));
}
let captureInstalled = false;
export function installDiagErrorCapture(): void {
  if (captureInstalled || typeof window === 'undefined') return;
  captureInstalled = true;
  window.addEventListener('error', (event) => pushError(event.message));
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    pushError(reason instanceof Error ? reason.message : reason);
  });
}
function readErrors(): { at: number; msg: string }[] {
  try {
    const parsed = JSON.parse(readStore(ERR_KEY) ?? '[]') as { at: number; msg: string }[];
    return Array.isArray(parsed) ? parsed.slice(-5) : [];
  } catch { return []; }
}

export function resetFolderCache(): void { folderCache = null; notify(); }
let folderCache: { at: number; value: Awaited<ReturnType<typeof describeArchiveFolder>> } | null = null;

/** Belegung des Browserspeichers (localStorage): Gesamtzeichen und die größten Einträge, ohne Inhalte. */
function storageUsage(): { chars: number; top: Array<{ key: string; chars: number }>; problem: string | null } {
  const sizes: Array<{ key: string; chars: number }> = [];
  let chars = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const size = key.length + (localStorage.getItem(key)?.length ?? 0);
      chars += size;
      sizes.push({ key: key.slice(0, 40), chars: size });
    }
  } catch { /* nicht lesbar */ }
  sizes.sort((a, b) => b.chars - a.chars);
  const problem = getStorageProblem();
  return { chars, top: sizes.slice(0, 4), problem: problem ? `${problem.key}: ${problem.message}`.slice(0, 120) : null };
}

export async function buildReport(ctx: DiagContext): Promise<Record<string, unknown>> {
  let outbox = -1;
  try { outbox = (await readPendingOutbox()).length; } catch { /* unbekannt */ }
  // Ordnerliste höchstens alle 5 Minuten neu einlesen (Dateien zählen kostet Zeit).
  if (!folderCache || Date.now() - folderCache.at > 5 * 60_000) {
    try { folderCache = { at: Date.now(), value: await describeArchiveFolder() }; } catch { /* alter Wert bleibt */ }
  }
  const folder = folderCache?.value ?? null;
  return {
    version: APP_VERSION,
    online: ctx.online,
    visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible',
    home: ctx.homeVisible,
    staffLoggedIn: ctx.staffLoggedIn,
    sync: ctx.syncStatus,
    outbox,
    // 1.12.: Übertragungsstand der Warteschlange (Cloud-Zustand, zurückgehaltene Einträge, letzter Fehler/Erfolg).
    upload: (() => {
      const s = getSyncStatus();
      return {
        state: s.state, held: s.held.slice(0, 5).map((h) => `${h.table}:${h.id}: ${h.reason}`.slice(0, 200)),
        lastError: s.lastError, lastErrorAt: s.lastErrorAt, lastUploadAt: s.lastUploadAt, lastEmptyAt: s.lastEmptyAt,
      };
    })(),
    lastBooking: ctx.lastBooking,
    updateWaiting: ctx.updateWaiting,
    folder,
    storage: storageUsage(),
    errors: readErrors(),
    sentAt: Date.now(),
  };
}

// ---- Cloud ----
const TABLE = 'pos_device_diagnostics';

export async function listDevices(): Promise<DiagRow[]> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const { data, error } = await supabase.from(TABLE).select('*').order('reported_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as DiagRow[];
}

export async function invokeGateway(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const { data, error } = await supabase.functions.invoke('woodmo-v3-diagnostics', { body });
  if (error) {
    let message = 'Diagnose-Dienst nicht erreichbar: ' + error.message;
    const response = (error as { context?: unknown }).context;
    if (response instanceof Response) {
      try {
        const parsed: unknown = await response.json();
        if (parsed && typeof parsed === 'object' && typeof (parsed as { error?: unknown }).error === 'string') {
          message = (parsed as { error: string }).error;
        }
      } catch { /* Transportfehler bleibt */ }
    }
    throw new Error(message);
  }
  if (!data || typeof data !== 'object') throw new Error('Unerwartete Antwort der Cloud.');
  return data as Record<string, unknown>;
}

/** Einmalige Registrierung dieser Installation in der Geräteliste ihrer Umgebung – ohne Datenbankänderung.
 *  Gleiche ID erneut (zweiter Tab, installierte App, Neustart, Update) = dieselbe Zeile, kein neuer Zähler.
 *  Vorhandene Namen bleiben; doppelte Namen werden unterscheidbar („Tablet“, „Tablet 1“, „Tablet 2“ …):
 *  das älteste Gerät behält den Namen. Neue Geräte ohne Namen heißen „Gerät N“ (nächste freie Nummer). */
let registered: { id: string; label: string } | null = null;
type NameRow = { device_id: string; label: string | null; created_at?: string | null };
function nextFree(base: string, taken: Set<string>, start: number): string {
  for (let n = start; n < 10_000; n++) { const name = `${base} ${n}`.slice(0, 40); if (!taken.has(name.toLowerCase())) return name; }
  return `${base} ${Date.now() % 10_000}`;
}
function isOlder(a: NameRow, b: NameRow): boolean {
  const ta = a.created_at ? Date.parse(a.created_at) : 0;
  const tb = b.created_at ? Date.parse(b.created_at) : 0;
  return ta !== tb ? ta < tb : a.device_id < b.device_id;
}
/** Doppelten Namen auflösen: hat ein älteres Gerät denselben Namen, bekommt dieses Gerät die nächste freie Zahl. */
async function resolveDuplicateName(id: string): Promise<string | null> {
  if (!supabase) return null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase.from(TABLE).select('device_id,label,created_at');
    if (error || !data) return null;
    const rows = data as NameRow[];
    const own = rows.find((row) => row.device_id === id);
    const name = (own?.label ?? '').trim();
    if (!own || !name) return name || null;
    const older = rows.some((row) => row.device_id !== id && (row.label ?? '').trim().toLowerCase() === name.toLowerCase() && isOlder(row, own));
    if (!older) return name;
    const taken = new Set(rows.filter((row) => row.device_id !== id).map((row) => (row.label ?? '').trim().toLowerCase()));
    const base = name.replace(/ \d+$/, '') || name;
    const fresh = nextFree(base, taken, 1);
    const { error: updateError } = await supabase.from(TABLE).update({ label: fresh }).eq('device_id', id);
    if (updateError) return name;
  }
  return null;
}
export async function registerOwnDevice(location: string | null): Promise<{ label: string }> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const id = getDeviceId();
  if (registered && registered.id === id) return registered;
  const mismatch = environmentMismatch();
  if (mismatch) throw new Error(mismatch);
  const { data: own, error } = await supabase.from(TABLE).select('device_id,label').eq('device_id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!own) {
    const { data: all, error: listError } = await supabase.from(TABLE).select('device_id,label');
    if (listError) throw new Error(listError.message);
    const taken = new Set(((all ?? []) as NameRow[]).map((row) => (row.label ?? '').trim().toLowerCase()));
    let label = hasDeviceLabel() ? getDeviceLabel() : '';
    if (!label) {
      const highest = ((all ?? []) as NameRow[]).reduce((max, row) => {
        const match = /^Gerät (\d+)$/i.exec((row.label ?? '').trim());
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0);
      label = nextFree('Gerät', taken, highest + 1);
    } else if (taken.has(label.toLowerCase())) {
      label = nextFree(label.replace(/ \d+$/, '') || label, taken, 1);
    }
    // 'ready' darf jedes Gerät anlegen (alte und neue Datenbankregel); der nächste Abgleich stellt auf AN.
    const { error: insertError } = await supabase.from(TABLE).insert({
      device_id: id, label, location, app_version: APP_VERSION, mode: 'ready', reported_at: new Date().toISOString(),
    });
    if (insertError && !/duplicate|23505/i.test(insertError.message)) throw new Error(insertError.message);
  } else if (!(own as NameRow).label?.trim() && hasDeviceLabel()) {
    await supabase.from(TABLE).update({ label: getDeviceLabel() }).eq('device_id', id);
  }
  // Gleichzeitige Registrierungen: Namensgleichheit nachträglich auflösen (ältestes Gerät behält den Namen).
  const label = (await resolveDuplicateName(id)) ?? getDeviceLabel();
  cacheDeviceLabel(label);
  registered = { id, label };
  return registered;
}
/** Alter Name bleibt für Aufrufer erhalten. */
export async function ensureOwnRow(location: string | null): Promise<void> { await registerOwnDevice(location); }

/** Dieses Gerät ausschalten: nur mit Administrator- oder Verwaltungspasswort, über den Diagnose-Dienst. */
export async function disableOwnDevice(password: string, location: string | null): Promise<void> {
  if (!supabase || !navigator.onLine) throw new Error('Ausschalten geht nur online (Passwortprüfung in der Cloud).');
  await ensureOwnRow(location);
  await invokeGateway({ action: 'set_mode', device_id: getDeviceId(), mode: 'off', password });
  storeMode('off');
}

/** Dieses Gerät einschalten: geht immer, ohne Passwort. AN ist Standard. */
export async function enableOwnDevice(location: string | null): Promise<void> {
  storeMode('on');
  if (!supabase || !navigator.onLine) return;
  await ensureOwnRow(location);
  const { error } = await supabase.from(TABLE).update({ mode: 'on' }).eq('device_id', getDeviceId());
  if (error) throw new Error('AN ist am Gerät gesetzt, die Cloud folgt beim nächsten Abgleich.');
}

/** Anderes Gerät fernsteuern (nur aus BEREIT/AN heraus möglich, weil nur diese Geräte lauschen). */
export async function setRemoteMode(deviceId: string, mode: DiagMode, password: string): Promise<void> {
  await invokeGateway({ action: 'set_mode', device_id: deviceId, mode, password });
  if (deviceId === getDeviceId()) storeMode(mode);
}
export async function sendRemoteCommand(deviceId: string, command: DiagCommand, password: string, force = false): Promise<void> {
  await invokeGateway({ action: 'command', device_id: deviceId, command, password, force });
}

/** Entfernt Geräteeinträge, die seit über 24 Stunden nichts gemeldet haben (nur Diagnose-Tabelle). */
export async function cleanupStaleDevices(password: string): Promise<number> {
  const result = await invokeGateway({ action: 'cleanup', password });
  return typeof result.removed === 'number' ? result.removed : 0;
}

/** Prüft nur das Passwort (serverseitig), ändert nichts. */
export async function verifyDiagnosticsPassword(password: string): Promise<void> {
  await invokeGateway({ action: 'verify', password });
}

/** Ein Durchlauf: Lebenszeichen/Bericht senden, Modus abgleichen, Befehle ausführen. */
/** Nur lesen, sehr klein: liegt für dieses Gerät ein Befehl bereit? */
export async function hasPendingCommand(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.from(TABLE).select('pending_command').eq('device_id', getDeviceId()).maybeSingle();
  if (error) return false;
  return !!(data as { pending_command?: string | null } | null)?.pending_command;
}

export async function diagnosticsTick(ctx: DiagContext, handlers: DiagHandlers): Promise<void> {
  let mode = getDiagMode();
  if (mode === 'off' || !supabase || !navigator.onLine) return;
  const id = getDeviceId();
  const { data: row, error } = await supabase.from(TABLE).select('*').eq('device_id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) {
    await registerOwnDevice(ctx.location);
    return;
  }
  // Name kommt aus der Cloud; einmal je Start doppelte Namen auflösen, dann lokal mitführen.
  if (!registered) { try { await registerOwnDevice(ctx.location); } catch { /* nächster Durchlauf */ } }
  else if (typeof (row as DiagRow).label === 'string' && (row as DiagRow).label.trim()) cacheDeviceLabel((row as DiagRow).label);
  const current = row as DiagRow;
  // Remote-Änderungen übernehmen: nur 'on' (mit Passwort gesetzt) oder 'off'/'ready' vom PC.
  if (current.mode === 'off' && mode !== 'off') {
    mode = 'off';
    storeMode(mode);
  }
  if (mode === 'off') return;
  // Ein früher gespeichertes BEREIT in der Cloud wird zu AN (Befehle und Dateien gehen nur bei AN).
  if (current.mode !== 'on') {
    await supabase.from(TABLE).update({ mode: 'on' }).eq('device_id', id);
    current.mode = 'on';
  }
  const base = {
    location: ctx.location, app_version: APP_VERSION,
    reported_at: new Date().toISOString(),
  };
  const report = await buildReport(ctx);
  await supabase.from(TABLE).update({ ...base, report }).eq('device_id', id);
  try { await serveFileTransfers(id); } catch { /* nächster Durchlauf */ }
  if (!current.pending_command) return;

  const outcome = await handlers.run(current.pending_command, current.command_force === true);
  if (!outcome.done) {
    await supabase.from(TABLE).update({ command_result: outcome.text.slice(0, 200), command_result_at: new Date().toISOString() })
      .eq('device_id', id);
    return;
  }
  await supabase.from(TABLE).update({
    pending_command: null, command_result: outcome.text.slice(0, 200), command_result_at: new Date().toISOString(),
  }).eq('device_id', id);
}
