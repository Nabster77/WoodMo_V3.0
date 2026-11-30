import { supabase } from '@/lib/supabaseClient';
import type { CashSession, Transaction } from '@/types';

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
}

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

export async function fetchCashSessions(generation: number, recentSince?: string | null): Promise<CashSession[]> {
  if (!supabase) throw new Error('Cloud ist nicht konfiguriert.');
  const rows: CashSession[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('pos_cash_sessions')
      .select('data')
      .eq('booking_generation', generation);
    if (recentSince) query = query.or(`date.gte.${recentSince},data->>closed.is.null,data->>closed.eq.false`);
    const { data, error } = await query
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page.map((r) => r.data).filter(isRecord<CashSession>));
    if (page.length < PAGE_SIZE) return rows;
  }
}

// Fetches sales newer than the given timestamp (or all when null) and every cash session.
export async function fetchCloudData(sinceTimestamp: number | null, generation: number, options?: PullOptions): Promise<CloudData> {
  const [{ rows: transactions, newestSyncedAt }, cashSessions] = await Promise.all([
    fetchTransactions(sinceTimestamp, generation, options?.sinceSyncedAt),
    fetchCashSessions(generation, options?.recentSessionsSince),
  ]);
  const newestTransactionTimestamp = transactions.reduce<number | null>(
    (max, t) => (max === null || t.timestamp > max ? t.timestamp : max),
    null,
  );
  return { generation, transactions, cashSessions, newestTransactionTimestamp, newestSyncedAt };
}
