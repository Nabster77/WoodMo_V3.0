import type { Category, Transaction } from '../types';
import type { StornoRecord } from './stornoRules';
import { projectFinancialTransactions } from './stornoReportProjection';
import type { StornoJournalTransaction } from './stornoReportProjection';
import { startOfDay, endOfDay, startOfWeek, startOfMonth, startOfYear, formatDate } from './format';

export type AnalysisKind = 'day' | 'week' | 'month' | 'year';
export type AnalysisLocation = 'all' | 'Friedrichshafen' | 'Bregenz';

export interface AnalysisBucket { label: string; fullLabel: string; startTs: number; revenue: number; bons: number }
export interface AnalysisRow { name: string; quantity: number; revenue: number }

export interface Analysis {
  kind: AnalysisKind;
  start: number;
  end: number;
  title: string;
  rangeLabel: string;
  revenue: number;          // Umsatz ohne Pfand, nach Storno-Gegenbuchungen
  salesRevenue: number;     // nur Verkäufe
  stornoRevenue: number;    // Gegenbuchungen (negativ)
  bons: number;
  stornos: number;
  avgBon: number;
  avgGapSeconds: number | null;
  pfandSaldo: number;
  buckets: AnalysisBucket[];
  bucketTitle: string;
  articles: AnalysisRow[];
  groups: AnalysisRow[];
  payment: { cash: number; card: number };
  /** Kontrolle: Summe der Zeitabschnitte = Gesamtumsatz */
  bucketsMatchTotal: boolean;
  bucketCount: number;
}

const DAY_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const round2 = (n: number) => Math.round(n * 100) / 100;

export function analysisRange(kind: AnalysisKind, anchor: number): { start: number; end: number } {
  if (kind === 'day') return { start: startOfDay(anchor), end: endOfDay(anchor) };
  if (kind === 'week') {
    const s = startOfWeek(anchor);
    const e = new Date(s); e.setDate(e.getDate() + 6);
    return { start: s, end: endOfDay(e.getTime()) };
  }
  if (kind === 'month') {
    const s = startOfMonth(anchor);
    const d = new Date(s); d.setMonth(d.getMonth() + 1); d.setDate(0);
    return { start: s, end: endOfDay(d.getTime()) };
  }
  const s = startOfYear(anchor);
  return { start: s, end: endOfDay(new Date(new Date(s).getFullYear(), 11, 31).getTime()) };
}

export function shiftAnchor(kind: AnalysisKind, anchor: number, dir: 1 | -1): number {
  const d = new Date(anchor);
  if (kind === 'day') d.setDate(d.getDate() + dir);
  else if (kind === 'week') d.setDate(d.getDate() + 7 * dir);
  else if (kind === 'month') d.setMonth(d.getMonth() + dir, 1);
  else d.setFullYear(d.getFullYear() + dir, 0, 1);
  return d.getTime();
}

export function computeAnalysis(
  transactions: readonly Transaction[], stornos: readonly StornoRecord[], categories: readonly Category[],
  kind: AnalysisKind, anchor: number, location: AnalysisLocation,
): Analysis {
  const { start, end } = analysisRange(kind, anchor);
  const inLoc = <T extends { location: string }>(x: T) => location === 'all' || x.location === location;
  const fin = projectFinancialTransactions(transactions.filter(inLoc), stornos.filter(inLoc), start, end + 1);

  const isReversal = (t: Transaction) => (t as Partial<StornoJournalTransaction>).isStornoProjection === true;
  let salesRevenue = 0, stornoRevenue = 0, bons = 0, stornoCount = 0, pfandCollected = 0, pfandReturned = 0;
  const payment = { cash: 0, card: 0 };
  const catNames = new Map(categories.map((c) => [c.id, c.name]));
  const articles = new Map<string, AnalysisRow>();
  const groups = new Map<string, AnalysisRow>();

  for (const t of fin) {
    const rev = isReversal(t);
    if (rev) { stornoRevenue += t.subtotal; stornoCount++; } else { salesRevenue += t.subtotal; bons++; }
    if (t.paymentMethod === 'card') payment.card += t.subtotal; else payment.cash += t.subtotal;
    for (const item of t.items) {
      if (item.isPfandRetoure) {
        const amount = Math.abs(item.pfand || item.price * item.quantity);
        pfandReturned += rev ? -amount : amount;
        continue;
      }
      pfandCollected += item.pfand;
      const line = item.price * item.quantity;
      const a = articles.get(item.name) ?? { name: item.name, quantity: 0, revenue: 0 };
      a.quantity += item.quantity; a.revenue += line; articles.set(item.name, a);
      const gName = catNames.get(item.categoryId) ?? 'Ohne Warengruppe';
      const g = groups.get(gName) ?? { name: gName, quantity: 0, revenue: 0 };
      g.quantity += item.quantity; g.revenue += line; groups.set(gName, g);
    }
  }

  // Zeitabschnitte: Tag = 24 Stunden, Woche = 7 Tage, Monat = 28–31 Tage, Jahr = 12 Monate.
  let buckets: AnalysisBucket[] = [];
  let bucketTitle = '';
  let indexOf: (ts: number) => number;
  if (kind === 'day') {
    bucketTitle = 'Umsatz je Stunde';
    buckets = Array.from({ length: 24 }, (_, h) => ({
      label: String(h).padStart(2, '0'), fullLabel: `${h}–${h + 1} Uhr`, startTs: new Date(start).setHours(h, 0, 0, 0), revenue: 0, bons: 0,
    }));
    indexOf = (ts) => new Date(ts).getHours();
  } else if (kind === 'week' || kind === 'month') {
    bucketTitle = 'Umsatz je Tag';
    const days = kind === 'week' ? 7 : new Date(end).getDate();
    buckets = Array.from({ length: days }, (_, i) => {
      const d = new Date(start); d.setDate(d.getDate() + i);
      const full = `${DAY_NAMES[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
      return { label: kind === 'week' ? `${DAY_NAMES[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.` : String(d.getDate()), fullLabel: full, startTs: d.getTime(), revenue: 0, bons: 0 };
    });
    indexOf = (ts) => Math.round((startOfDay(ts) - start) / 86_400_000);
  } else {
    bucketTitle = 'Umsatz je Monat';
    const year = new Date(start).getFullYear();
    buckets = MONTH_NAMES.map((m, i) => ({ label: m.slice(0, 3), fullLabel: m, startTs: new Date(year, i, 1).getTime(), revenue: 0, bons: 0 }));
    indexOf = (ts) => new Date(ts).getMonth();
  }
  let outOfRange = 0;
  for (const t of fin) {
    const raw = indexOf(t.timestamp);
    if (raw < 0 || raw >= buckets.length) outOfRange++;
    const i = Math.min(buckets.length - 1, Math.max(0, raw));
    buckets[i].revenue += t.subtotal;
    if (!isReversal(t)) buckets[i].bons += 1;
  }

  // Ø Abstand zwischen Bons: aufeinanderfolgende Bons je Standort und Tag, Pausen über 30 Minuten zählen nicht.
  // Bar-Pfandauszahlung eines Kartenkaufs ist kein eigener Kundenbon (zählt nicht für Ø Bon/Abstand).
  const sales = fin.filter((t) => !isReversal(t) && t.paymentSplitRole !== 'cash-pfand-payout').sort((a, b) => a.timestamp - b.timestamp);
  const lastByKey = new Map<string, number>();
  let gapSum = 0, gapN = 0;
  for (const t of sales) {
    const key = `${t.location}|${startOfDay(t.timestamp)}`;
    const prev = lastByKey.get(key);
    if (prev !== undefined && t.timestamp - prev <= 30 * 60_000) { gapSum += t.timestamp - prev; gapN++; }
    lastByKey.set(key, t.timestamp);
  }

  const revenue = round2(salesRevenue + stornoRevenue);
  const bucketSum = round2(buckets.reduce((s, b) => s + b.revenue, 0));
  const byRevenue = (a: AnalysisRow, b: AnalysisRow) => b.revenue - a.revenue || a.name.localeCompare(b.name, 'de');
  const title = kind === 'day' ? 'Tagesanalyse' : kind === 'week' ? 'Wochenanalyse' : kind === 'month' ? 'Monatsanalyse' : 'Jahresanalyse';
  const rangeLabel = formatDate(start) === formatDate(end) ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
  return {
    kind, start, end, title, rangeLabel,
    revenue, salesRevenue: round2(salesRevenue), stornoRevenue: round2(stornoRevenue),
    bons, stornos: stornoCount, avgBon: sales.length ? round2(salesRevenue / sales.length) : 0,
    avgGapSeconds: gapN ? Math.round(gapSum / gapN / 1000) : null,
    pfandSaldo: round2(pfandCollected - pfandReturned),
    buckets: buckets.map((b) => ({ ...b, revenue: round2(b.revenue) })), bucketTitle,
    articles: [...articles.values()].map((a) => ({ ...a, revenue: round2(a.revenue) })).sort(byRevenue),
    groups: [...groups.values()].map((g) => ({ ...g, revenue: round2(g.revenue) })).sort(byRevenue),
    payment: { cash: round2(payment.cash), card: round2(payment.card) },
    bucketsMatchTotal: outOfRange === 0 && Math.abs(bucketSum - revenue) < 0.005,
    bucketCount: buckets.length,
  };
}
