const MODE_KEY = 'pos_test_mode';

// Set once at module load from localStorage so the flag is correct before
// any component (e.g. useStore) reads from storage on initial render.
let testModeActive = false;
try {
  testModeActive = localStorage.getItem(MODE_KEY) === 'true';
} catch {
  // localStorage unavailable — default to active (real) mode
}

export function isTestMode(): boolean {
  return testModeActive;
}

export function setTestMode(active: boolean): void {
  testModeActive = active;
  try {
    localStorage.setItem(MODE_KEY, String(active));
  } catch {
    // ignore
  }
}

export const STORAGE_KEYS = {
  categories: 'pos_categories',
  products: 'pos_products',
  transactions: 'pos_transactions',
  theme: 'pos_theme',
  /** true, sobald jemand auf diesem Gerät selbst hell/dunkel umgeschaltet hat. */
  themeUserChoice: 'pos_theme_user_choice_v1',
  cashSessions: 'pos_cash_sessions',
  selectedLocation: 'pos_selected_location',
  pfandSettings: 'pos_pfand_settings',
  shotOptions: 'pos_shot_options',
  cloudBackfilled: 'pos_cloud_backfilled',
  catalogSync: 'pos_catalog_sync',
  catalogBackupPrefix: 'pos_catalog_backup_',
  bookingResetAt: 'pos_booking_reset_at',
  staffUsers: 'pos_staff_users',
  lastStaffId: 'pos_last_staff_id',
  managerCredential: 'pos_manager_credential',
  rootPasswordChanged: 'pos_root_password_changed',
  rootPasswordNoticeDismissed: 'pos_root_password_notice_dismissed',
  /** 3.47.10: Nur lokal vorhandene Einträge einer Kasse, die ein anderes Gerät in der Cloud abgeschlossen hat (Sicherung). */
  cloudCloseLeftovers: 'pos_cloud_close_leftovers',
} as const;

// In test mode, bookings (transactions + cash sessions) are ephemeral:
// they live only in memory for the current session and are never persisted.
// Articles, categories, images and other settings ARE persisted so that
// everything configured in test mode carries over when switching to active mode.
const EPHEMERAL_KEYS: ReadonlySet<string> = new Set([
  STORAGE_KEYS.transactions,
  STORAGE_KEYS.cashSessions,
]);

export function loadJSON<T>(key: string, fallback: T): T {
  if (testModeActive && EPHEMERAL_KEYS.has(key)) return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Letzter Schreibfehler (z. B. Speicher voll). Wird in der Diagnose angezeigt, statt still verschluckt zu werden. */
let lastStorageProblem: { key: string; at: number; message: string } | null = null;
export function getStorageProblem(): { key: string; at: number; message: string } | null {
  return lastStorageProblem;
}

/**
 * Katalog-Sicherungskopien (pos_catalog_backup_<Zeit>) sind reine Zusatzkopien des Artikelkatalogs und
 * enthalten die Artikelbilder. Sie belegten den knappen Browserspeicher (ca. 5 Mio. Zeichen) und wurden
 * nie aufgeräumt. Behalten werden nur die neuesten `keepNewest`; Kassendaten werden hier nie angefasst.
 */
export function pruneCatalogBackups(keepNewest = 1): number {
  try {
    const prefix = STORAGE_KEYS.catalogBackupPrefix;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    keys.sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
    const drop = keys.slice(Math.max(0, keepNewest));
    drop.forEach(k => localStorage.removeItem(k));
    return drop.length;
  } catch {
    return 0;
  }
}

/** Speichert im localStorage. Gibt false zurück, wenn der Speicher voll war (Fehler steht dann in der Diagnose). */
export function saveJSON<T>(key: string, value: T): boolean {
  if (testModeActive && EPHEMERAL_KEYS.has(key)) return true;
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    if (lastStorageProblem?.key === key) lastStorageProblem = null;
    return true;
  } catch (firstError) {
    let error: unknown = firstError;
    // Speicher voll: zuerst die Katalog-Zusatzkopien freigeben (Kassendaten bleiben unberührt), dann erneut versuchen.
    if (!key.startsWith(STORAGE_KEYS.catalogBackupPrefix) && pruneCatalogBackups(0) > 0) {
      try {
        localStorage.setItem(key, text);
        if (lastStorageProblem?.key === key) lastStorageProblem = null;
        return true;
      } catch (retryError) {
        error = retryError;
      }
    }
    lastStorageProblem = { key, at: Date.now(), message: error instanceof Error ? error.message : String(error) };
    return false;
  }
}

// Clears persisted bookings so active mode starts with a clean slate.
// Called when switching from test to active mode.
export function clearBookings(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.transactions);
    localStorage.removeItem(STORAGE_KEYS.cashSessions);
  } catch {
    // ignore
  }
}
