import { supabase } from '@/lib/supabaseClient';
import type { CashSession, Transaction } from '@/types';
import { refreshDue } from '@/lib/syncThrottle';

const PAGE_SIZE = 1000;
// Transactions are compared by timestamp; a small overlap guards against
// rows that were uploaded late with an older timestamp.
const CURSOR_OVERLAP_MS = 60_000;

export interface CloudData {
  generation: number;
  transactions: Transaction[];
  cashSessions: CashSession[];
  newestTransactionTimestamp: number | null;
  /** 1.12.: neuester Cloud-Eingang (synced_at) der geladenen Bons – Startpunkt für den nächsten schrittweisen Abruf. */
  newestSyncedAt?: string | null;
  pendingSessionIds?: string[];
}

/** 1.12.: Schrittweiser Abruf: nur Bons, die seit `sinceSyncedAt` in der Cloud eingegangen sind, und nur offene
 * oder junge Kassen (Datum ab `recentSessionsSince`). Das Zusammenführen auf dem Gerät ist rein ergänzend. */
export interface PullOptions {
  sinceSyncedAt?: string | null;
  recentSessionsSince?: string | null;
  /** 1.12.: Auf dem Gerät bereits abgeschlossene Kassen. Abgeschlossene Kassen ändert die Cloud nie mehr (Datenbank-Sperre),
   * deshalb werden sie im schrittweisen Abruf nicht erneut geladen (je ca. 0,5 MB durch den Tagesabschluss-Schnappschuss). */
  knownClosedSessionIds?: readonly string[];
  /** 1.12.: Auf dem Gerät noch offene Kassen – werden immer mitgeprüft, auch wenn sie älter als `recentSessionsSince` sind. */
  localOpenSessionIds?: readonly string[];
}

const SAFE_ID = /^[A-Za-z0-9_.:-]+$/;
/** 3.47: Zeitpunkt des letzten vollständigen Abrufs je offener Kasse (nur im Speicher). */
const sessionRefreshedAt = new Map<string, number>();
const ID_CHUNK = 40;

function isRecord<T extends { id: string }>(value: unknown): value is T {
  return typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string';
}

async function fetchTransactions(sinceTimestamp: number | null, generation: number, sinceSyncedAt?: string | null): Promise<{ rows: Transaction[]; newestSyncedAt: string | null }> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const rows: Transaction[] = [];
  let newestSyncedAt: string | null = null;
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase.from('pos_transactions').select('data,synced_at').eq('booking_generation', generation).order('id').range(from, from + PAGE_SIZE - 1);
    if (sinceTimestamp !== null) query = query.gte('timestamp', sinceTimestamp - CURSOR_OVERLAP_MS);
    if (sinceSyncedAt) query = query.gte('synced_at', sinceSyncedAt);
    const { data, error } = await query;
    if (error) throw error;
    const page = data ?? [];
    for (const r of page) {
      const at = typeof r.synced_at === 'string' ? r.synced_at : null;
      if (at && (newestSyncedAt === null || Date.parse(at) > Date.parse(newestSyncedAt))) newestSyncedAt = at;
    }
    rows.push(...page.map((r) => r.data).filter(isRecord<Transaction>));
    if (page.length < PAGE_SIZE) return { rows, newestSyncedAt: newestSyncedAt === null ? null : new Date(Date.parse(newestSyncedAt)).toISOString() };
  }
}

export async function fetchCashSessions(generation: number, recentSince?: string | null, options?: Pick<PullOptions, 'knownClosedSessionIds' | 'localOpenSessionIds'>): Promise<CashSession[]> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  if (recentSince) return fetchChangedCashSessions(generation, recentSince, options);
  const rows: CashSession[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('pos_cash_sessions')
      .select('data')
      .eq('booking_generation', generation)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page.map((r) => r.data).filter(isRecord<CashSession>));
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** 1.12.: Schrittweise: erst eine kleine Liste (nur Kennung + abgeschlossen) der offenen, jungen und lokal offenen Kassen,
 * dann nur die Kassen vollständig laden, die das Gerät noch nicht als abgeschlossen kennt. */
async function fetchChangedCashSessions(generation: number, recentSince: string, options?: Pick<PullOptions, 'knownClosedSessionIds' | 'localOpenSessionIds'>): Promise<CashSession[]> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const filters = [`date.gte.${recentSince}`, 'data->>closed.is.null', 'data->>closed.eq.false'];
  const localOpen = (options?.localOpenSessionIds ?? []).filter((id) => SAFE_ID.test(id)).slice(0, ID_CHUNK);
  if (localOpen.length) filters.push(`id.in.(${localOpen.join(',')})`);
  const { data: list, error: listError } = await supabase
    .from('pos_cash_sessions')
    .select('id,closed:data->closed')
    .eq('booking_generation', generation)
    .or(filters.join(','))
    .order('id')
    .limit(PAGE_SIZE);
  if (listError) throw listError;
  const knownClosed = new Set(options?.knownClosedSessionIds ?? []);
  const knownOpen = new Set(options?.localOpenSessionIds ?? []);
  const now = Date.now();
  const needed = ((list ?? []) as unknown as { id: unknown; closed: unknown }[])
    .filter((r) => typeof r?.id === 'string')
    .filter((r) => {
      const id = r.id as string;
      const cloudClosed = r.closed === true;
      if (cloudClosed && knownClosed.has(id)) return false; // abgeschlossen = unveränderlich, schon vorhanden
      if (!knownClosed.has(id) && !knownOpen.has(id)) return true; // dem Gerät unbekannt: sofort laden
      if (cloudClosed) return true; // in der Cloud inzwischen abgeschlossen: sofort laden
      // 3.47: Offene Kasse, die das Gerät schon hat: höchstens alle 5 Minuten (oder nach „Sync Cloud“) neu laden.
      return refreshDue(sessionRefreshedAt.get(id), now);
    })
    .map((r) => r.id as string);
  const rows: CashSession[] = [];
  for (let i = 0; i < needed.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from('pos_cash_sessions')
      .select('data')
      .eq('booking_generation', generation)
      .in('id', needed.slice(i, i + ID_CHUNK));
    if (error) throw error;
    rows.push(...(data ?? []).map((r) => r.data).filter(isRecord<CashSession>));
  }
  for (const row of rows) sessionRefreshedAt.set(row.id, now);
  return rows;
}

/** 1.12.: Kassenstatus für die Update-Prüfung ohne Buchungen und ohne Tagesabschluss-Schnappschuss (wenige KB statt mehrerer MB). */
export async function fetchRegisterSessions(generation: number): Promise<CashSession[]> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const { data, error } = await supabase
    .from('pos_cash_sessions')
    .select('id,location,discarded:data->discarded,closed:data->closed,openedAt:data->openedAt,closedAt:data->closedAt,' +
      'dailyCloseFinalizedAt:data->dailyCloseFinalizedAt,dailyCloseReceiptNumber:data->dailyCloseReceiptNumber,' +
      'dailyCloseReceiptLocation:data->dailyCloseReceiptLocation,dailyCloseReceiptYear:data->dailyCloseReceiptYear,' +
      'snapshotFinalizedAt:data->dailyCloseSnapshot->finalizedAt,dataLocation:data->location')
    .eq('booking_generation', generation)
    .order('id')
    .limit(PAGE_SIZE);
  if (error) throw error;
  return ((data ?? []) as unknown as Record<string, unknown>[]).filter((r) => typeof r?.id === 'string').map((row) => {
    return {
      id: row.id,
      location: row.dataLocation ?? row.location,
      discarded: row.discarded ?? undefined,
      closed: row.closed === true,
      openedAt: row.openedAt,
      closedAt: row.closedAt ?? undefined,
      dailyCloseFinalizedAt: row.dailyCloseFinalizedAt ?? undefined,
      dailyCloseReceiptNumber: row.dailyCloseReceiptNumber ?? undefined,
      dailyCloseReceiptLocation: row.dailyCloseReceiptLocation ?? undefined,
      dailyCloseReceiptYear: row.dailyCloseReceiptYear ?? undefined,
      // Nur als Kennzeichen „Schnappschuss vorhanden“ – der Inhalt wird hier nie gebraucht.
      dailyCloseSnapshot: row.snapshotFinalizedAt != null ? { finalizedAt: row.snapshotFinalizedAt } : undefined,
    } as unknown as CashSession;
  });
}

// Fetches sales newer than the given timestamp (or all when null) and every cash session.
export async function fetchCloudData(sinceTimestamp: number | null, generation: number, options?: PullOptions): Promise<CloudData> {
  const [{ rows: transactions, newestSyncedAt }, cashSessions] = await Promise.all([
    fetchTransactions(sinceTimestamp, generation, options?.sinceSyncedAt),
    fetchCashSessions(generation, options?.recentSessionsSince, options),
  ]);
  const newestTransactionTimestamp = transactions.reduce<number | null>(
    (max, t) => (max === null || t.timestamp > max ? t.timestamp : max),
    null,
  );
  return { generation, transactions, cashSessions, newestTransactionTimestamp, newestSyncedAt };
}
