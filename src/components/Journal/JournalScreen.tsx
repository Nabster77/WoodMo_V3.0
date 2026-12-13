import { useEffect, useMemo, useRef, useState } from 'react';
import { DateNav, shiftIsoDay, useDaySwipe } from '@/components/DateNav';
import { SpiritBadge } from '@/components/POS/ProductTile';
import { locationStyle, LOCATION_COLORS } from '@/lib/locationColors';
import { exportJournalExcel } from '@/lib/journalExcel';
import { compareJournalRows, compareJournalTransactions, type JournalSort } from '@/lib/journalOrdering';
import { filterItemsForSearch, itemSearchText, normalizeSearch, paymentSearchText, txLevelSearchText } from '@/lib/journalSearch';
import { openingBalanceOfDays } from '@/lib/dayOverview';
import { loadDailyCloseArchive, sessionCloseArchiveKey } from '@/lib/dailyCloseArchive';
import type { Category, CashSession, Product, StaffUser, Transaction } from '@/types';
import { withCurrentCategories } from '@/lib/reportCategory';
import type { StornoRecord } from '@/lib/stornoRules';
import { projectFinancialTransactions } from '@/lib/stornoReportProjection';
import type { StornoJournalTransaction } from '@/lib/stornoReportProjection';
import { exportStornoDocument } from '@/lib/stornoReceiptPdf';
import {
  amountColor, formatCurrency, formatDate, formatDateGermanFromISO, formatDateISO, formatDateLong, parseGermanDate,
  formatTime,
  startOfDay, endOfDay, startOfWeek, startOfMonth, startOfYear,
  monthLabel, yearLabel, getWeekNumber,
} from '@/lib/format';
import { DynamicIcon } from '@/components/DynamicIcon';
import { buildJournalFileName, exportJournalPdf, exportJournalPdfBatch, openJournalPrintBatch, openJournalPrintDialog } from '@/lib/journalPdfFile';
import { cashAuditRecordsFromSessions, closedSessionReport } from '@/lib/dailyReport';
import { formatDailyCloseReceiptNumber } from '@/lib/dailyCloseReceipt';
import { AnalysisDialog } from '@/components/Journal/AnalysisDialog';
import type { AnalysisKind } from '@/lib/journalAnalysis';
import { JournalPreviewDialog } from '@/components/Journal/JournalPreviewDialog';
import { calculatePfandOverview, computeJournalStats, type JournalReportData } from '@/lib/journalPdf';
import { mergeTaxByRate, getTaxByRate, isTaxFreeItem, isReducedRate, sortedRateKeys, transactionNet, transactionTax, transactionPfandTax } from '@/lib/tax';
import {
  TrendingUp, Clock, Receipt, ChevronDown, ChevronUp,
  Filter, Package, Euro, Trophy, MapPin, CalendarDays, RotateCcw,
  Recycle, Banknote, CreditCard, Printer, FileDown, ClipboardCheck, CheckSquare, Square, Eye,
} from 'lucide-react';

type Period = 'daily' | 'weekly' | 'lastweek' | 'monthly' | 'yearly' | 'day' | 'custom';

type GroupMode = 'category' | 'article' | 'tax' | 'bestseller' | 'transaction' | 'dailyClose';
type LocationFilter = 'all' | 'Friedrichshafen' | 'Bregenz';
type DailyCloseStatus = 'all' | 'numbered' | 'pending';
type JournalSelection = {
  period: Period; groupMode: GroupMode; locationFilter: LocationFilter;
  customFrom: string; customTo: string; journalSearch: string;
  dailyCloseStatus: DailyCloseStatus; journalSort: JournalSort;
};

// 13.12.: Standard ist die Kassenübersicht (Summen plus Warengruppen). MwSt-Klassen werden
// immer in den Summen mit ausgewiesen und sind deshalb keine eigene Auswahl mehr.
const groupModes = [
  { mode: 'category', label: 'Kassenübersicht' },
  { mode: 'dailyClose', label: 'Tagesabschlüsse' },
  { mode: 'transaction', label: 'Einzel-Bons' },
  { mode: 'bestseller', label: 'Bestseller' },
  { mode: 'article', label: 'Einzelartikel' },
] as const;

const NO_PRODUCTS: Product[] = [];
// Datum für die Suche ohne Wochentag (sonst trifft „Mo“ jeden Montag).
const plainDate = (ts: number) => formatDateISO(ts).split('-').reverse().join('.');

function defaultSelection(): JournalSelection {
  const today = formatDateISO(Date.now());
  // Standard (13.12.): alle Standorte, heute, Kassenübersicht, keine Sortierung.
  return { period: 'daily', groupMode: 'category', locationFilter: 'all',
    customFrom: today, customTo: today, journalSearch: '', dailyCloseStatus: 'all', journalSort: 'none' };
}
let sessionSelection: JournalSelection | null = null;
/** Beim Abmelden des Admins aufrufen: nächster Journal-Aufruf startet mit der Standardansicht. */
export function resetJournalSelection(): void { sessionSelection = null; }

interface Props {
  transactions: Transaction[];
  stornos: StornoRecord[];
  categories: Category[];
  cashSessions: CashSession[];
  defaultLocation?: Exclude<LocationFilter, 'all'>;
  currentStaff?: StaffUser | null;
  /** Aktueller Katalog: ordnet Bons zusammengelegter Warengruppen der heutigen Gruppe zu (nur Anzeige). */
  products?: Product[];
}

export function JournalScreen({ transactions: storedTransactions, stornos, categories, cashSessions, currentStaff, products = NO_PRODUCTS }: Props) {
  const transactions = useMemo(() => withCurrentCategories(storedTransactions, categories, products), [storedTransactions, categories, products]);
  // 24.11.: Filter bleibt während der Admin-Sitzung erhalten (auch beim erneuten Öffnen);
  // erst beim Abmelden des Admins zurück auf die Standardansicht (resetJournalSelection).
  const [selection, setSelection] = useState<JournalSelection>(() => sessionSelection ?? defaultSelection());
  useEffect(() => { sessionSelection = selection; }, [selection]);
  const { period, groupMode, locationFilter, customFrom, customTo, journalSearch, dailyCloseStatus, journalSort } = selection;
  const [draft, setDraft] = useState<JournalSelection | null>(null);
  const [dateError, setDateError] = useState('');
  // Jede Änderung wirkt sofort auf Liste und Summen; Datumsfelder erst, wenn gültig.
  const edit = (change: Partial<JournalSelection>) => {
    setDraft(current => {
      if (!current) return current;
      const next = { ...current, ...change };
      const from = next.period === 'day' || next.period === 'custom' ? parseGermanDate(next.customFrom) : customFrom;
      const to = next.period === 'custom' ? parseGermanDate(next.customTo) : from;
      if (!from || !to) setDateError('Bitte ein gültiges Datum eingeben.');
      else if (to < from) setDateError('Das Bis-Datum muss am oder nach dem Von-Datum liegen.');
      else {
        setDateError('');
        setSelection({ ...next, customFrom: from, customTo: to });
        setSelectedCloseIds(null);
      }
      return next;
    });
  };

  // Änderungen wirken sofort; Enter im Suchfeld schickt kein Formular ab.
  function closeFilter(event: React.FormEvent) { event.preventDefault(); }

  function resetFilter() {
    const standard = defaultSelection();
    setDateError('');
    setSelection(standard);
    setSelectedCloseIds(null);
    setDraft({ ...standard, customFrom: formatDateGermanFromISO(standard.customFrom), customTo: formatDateGermanFromISO(standard.customTo) });
  }

  const [archive, setArchive] = useState<CashSession[]>([]);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  useEffect(() => {
    if (groupMode !== 'dailyClose') return;
    let active = true;
    void loadDailyCloseArchive(false).then(
      (reports) => { if (active) { setArchive(reports); setArchiveError(null); } },
      (error: unknown) => { if (active) setArchiveError(error instanceof Error ? error.message : String(error)); },
    );
    return () => { active = false; };
  }, [groupMode]);
  const [selectedCloseIds, setSelectedCloseIds] = useState<Set<string> | null>(null);
  const [previewReport, setPreviewReport] = useState<JournalReportData | null>(null);

  const [today, setToday] = useState(() => formatDateISO(Date.now()));
  useEffect(() => {
    const refresh = () => setToday(formatDateISO(Date.now()));
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);

  // Datumsnavigation (23.11.): ‹ Datum › wählt einen einzelnen Tag; heute = Tagesjournal.
  const navDay = period === 'day' ? customFrom : today;
  function showDay(iso: string) {
    if (iso > today) return;
    setSelection((current) => ({ ...current, period: iso === today ? 'daily' : 'day', customFrom: iso, customTo: iso }));
    setSelectedCloseIds(null);
    setDraft(null);
  }
  const swipe = useDaySwipe(() => showDay(shiftIsoDay(navDay, -1)), () => showDay(shiftIsoDay(navDay, 1)));
  // „Letzter Umsatztag“: jüngster Tag (bis heute) mit Bons am gewählten Standort.
  const lastSalesDay = useMemo(() => {
    let latest: string | null = null;
    for (const t of transactions) {
      if (locationFilter !== 'all' && t.location !== locationFilter) continue;
      const day = formatDateISO(t.timestamp);
      if (day <= today && (latest === null || day > latest)) latest = day;
    }
    return latest;
  }, [transactions, locationFilter, today]);

  const { start, end, headerLabel } = useMemo(() => {
    const now = Date.now();
    switch (period) {
      case 'daily': return { start: startOfDay(now), end: endOfDay(now), headerLabel: `Tagesjournal - ${formatDateLong(now)}` };
      case 'weekly': {
        const ws = startOfWeek(now);
        const we = endOfDay(now);
        const kw = getWeekNumber(now);
        return { start: ws, end: we, headerLabel: `Wochenjournal - KW ${kw} (${formatDate(ws)} - ${formatDate(we)})` };
      }
      case 'lastweek': {
        // Vorwoche Mo–So, wird als Wochenjournal (Ordner „Wochenjournal“) abgelegt.
        const ws = new Date(startOfWeek(now));
        ws.setDate(ws.getDate() - 7);
        const sunday = new Date(ws);
        sunday.setDate(sunday.getDate() + 6);
        const kw = getWeekNumber(ws.getTime());
        return { start: ws.getTime(), end: endOfDay(sunday.getTime()), headerLabel: `Wochenjournal - KW ${kw} (${formatDate(ws.getTime())} - ${formatDate(sunday.getTime())})` };
      }
      case 'monthly': return { start: startOfMonth(now), end: endOfDay(now), headerLabel: `Monatsjournal - ${monthLabel(now)}` };
      case 'yearly': return { start: startOfYear(now), end: endOfDay(now), headerLabel: `Jahresjournal - ${yearLabel(now)}` };
      case 'day': {
        const day = new Date(customFrom + 'T00:00:00').getTime();
        return { start: day, end: endOfDay(day), headerLabel: 'Tagesjournal - ' + formatDateLong(day) };
      }
      case 'custom': {
        const s = startOfDay(new Date(customFrom + 'T00:00:00').getTime());
        const e = endOfDay(new Date(customTo + 'T00:00:00').getTime());
        return { start: s, end: e, headerLabel: `Zeitraum: ${formatDate(s)} bis ${formatDate(e)}` };
      }
    }
  }, [period, customFrom, customTo, today]);

  const filteredTx = useMemo(() => {
    const search = normalizeSearch(journalSearch);
    const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
    return transactions.filter((t) => {
      if (t.timestamp < start || t.timestamp > end || (locationFilter !== 'all' && t.location !== locationFilter)) return false;
      if (!search) return true;
      return txLevelSearchText(t, [plainDate(t.timestamp), formatDateISO(t.timestamp)]).includes(search)
        || t.items.some((item) => itemSearchText(item, categoryNames).includes(search));
    });
  }, [transactions, start, end, locationFilter, journalSearch, categories]);

  const filteredStornos = useMemo(() => {
    const search = normalizeSearch(journalSearch);
    return stornos.filter((record) => {
      if (record.timestamp < start || record.timestamp > end ||
          (locationFilter !== 'all' && record.location !== locationFilter)) return false;
      if (!search) return true;
      // Gleiche Suchregeln wie bei Verkäufen (Datum, Mitarbeiter, Zahlart, Artikel, Warengruppe, MwSt).
      const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
      return [record.id, record.originalTransactionId, record.reason, record.location,
        txLevelSearchText({ ...record.originalSnapshot, employeeName: record.employeeName, paymentMethod: record.paymentMethod },
          [plainDate(record.timestamp), formatDateISO(record.timestamp)]),
        ...record.originalSnapshot.items.map((item) => itemSearchText(item, categoryNames))]
        .join(' ').toLocaleLowerCase('de-DE').includes(search);
    });
  }, [stornos, start, end, locationFilter, journalSearch, categories]);
  const financialTx = useMemo(
    () => projectFinancialTransactions(filteredTx, filteredStornos, start, end + 1),
    [filteredTx, filteredStornos, start, end],
  );
  const taxByRateMap = useMemo(() => mergeTaxByRate(financialTx), [financialTx]);
  // Suche schränkt die Artikel-/Warengruppen-/MwSt-/Bestseller-Liste auf passende Positionen ein.
  const viewTx = useMemo(() => {
    const search = normalizeSearch(journalSearch);
    if (!search) return financialTx;
    const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
    return filterItemsForSearch(financialTx, search, categoryNames, (tx) => [plainDate(tx.timestamp), formatDateISO(tx.timestamp)]);
  }, [financialTx, journalSearch, categories]);

  const stats = useMemo(() => computeJournalStats(financialTx), [financialTx]);
  // Bei „Alle Standorte“: Umsatz und Bons je Standort, damit man die Einzelwerte (z. B. Bregenz) wiedererkennt.
  const byLocation = useMemo(() => {
    const rows = { Bregenz: { revenue: 0, bons: 0 }, Friedrichshafen: { revenue: 0, bons: 0 } };
    for (const t of financialTx) {
      const r = rows[t.location as 'Bregenz' | 'Friedrichshafen'];
      if (!r) continue;
      r.revenue += t.subtotal;
      if (!(t as { isStornoProjection?: boolean }).isStornoProjection) r.bons++;
    }
    return rows;
  }, [financialTx]);
  const [analysisKind, setAnalysisKind] = useState<AnalysisKind | null>(null);
  // Aufschlüsselung: Verkäufe, Stornos (Gegenbuchung am Stornotag) und davon Bons aus früheren Zeiträumen.
  const breakdown = useMemo(() => {
    let sales = 0, stornoSum = 0, salesCount = 0, pfandOnlyCount = 0;
    for (const t of financialTx) {
      if ((t as { isStornoProjection?: boolean }).isStornoProjection) stornoSum += t.subtotal; else { sales += t.subtotal; salesCount++; if (t.subtotal === 0 && t.total < 0) pfandOnlyCount++; }
    }
    const earlier = filteredStornos.filter((r) => r.originalSnapshot.timestamp < start);
    const earlierSum = earlier.reduce((sum, r) => sum + r.originalSnapshot.subtotal, 0);
    return { sales, stornoSum, salesCount, pfandOnlyCount, stornoCount: filteredStornos.length, earlierCount: earlier.length, earlierSum };
  }, [financialTx, filteredStornos, start]);

  const relevantSessions = useMemo(
    () => cashSessions.filter((s) => {
      const sDate = new Date(s.date + 'T00:00:00').getTime();
      return !s.discarded && sDate >= start && sDate <= end &&
        (locationFilter === 'all' || s.location === locationFilter);
    }),
    [cashSessions, start, end, locationFilter],
  );

  // Je Standort und Tag nur der Morgenbestand der ersten Kasse (keine Doppelzählung).
  const totalOpeningBalance = openingBalanceOfDays(relevantSessions);
  const sessionLocationLabel = locationFilter === 'all' ? 'Alle Standorte' : locationFilter;
  // Immer sichtbar, welcher Zeitraum angezeigt wird (z. B. „Dieses Jahr · 01.01.2026 – 13.12.2026“).
  const periodNames: Record<string, string> = {
    daily: 'Heute', day: 'Tag', weekly: 'Diese Woche', 
    monthly: 'Dieser Monat', yearly: 'Dieses Jahr', custom: 'Individueller Zeitraum',
  };
  const rangeLabel = formatDate(start) === formatDate(end) ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
  const periodHeading = `${periodNames[period] ?? ''} · ${rangeLabel}`;
  // 24.11.: kompakte Überschrift statt „Umsatz im Zeitraum“, folgt sofort den Filtern.
  const summaryTitle = [
    headerLabel.replace('journal - ', 'übersicht ').replace('Zeitraum: ', 'Übersicht ').split(' (')[0],
    period === 'daily' || period === 'day' ? null : rangeLabel,
    sessionLocationLabel,
    groupModes.find(option => option.mode === groupMode)?.label,
  ].filter(Boolean).join(' · ');
  // The control total is intentionally independent from the displayed period:
  // every journal shows the current calendar year's deposit balance.
  const yearlyPfandOverview = useMemo(
    // 24.11.: nur Standort und gewählter Zeitraum (Start/Ende einschließlich).
    () => calculatePfandOverview(projectFinancialTransactions(transactions, stornos), start, end, locationFilter, sessionLocationLabel),
    [transactions, stornos, start, end, locationFilter, sessionLocationLabel],
  );
  const periodLabel = formatDate(start) + (formatDate(start) === formatDate(end) ? '' : ' bis ' + formatDate(end));
  const reportData = (): JournalReportData => ({
    headerLabel: period === 'daily' || period === 'day' || period === 'custom' ? headerLabel : headerLabel.split(' (')[0] + ' · ' + periodLabel,
    journalView: groupMode === 'dailyClose' ? undefined : { mode: groupMode, sort: journalSort, search: journalSearch },
    location: sessionLocationLabel,
    transactions: financialTx,
    stornos: filteredStornos,
    categories,
    fileName: buildJournalFileName(period === 'lastweek' ? 'weekly' : period === 'day' ? 'daily' : period, start, end, locationFilter),
    reportPeriodStart: start,
    exportedByName: currentStaff?.name,
    cashAuditRecords: cashAuditRecordsFromSessions(relevantSessions)
      .filter((record) => record.timestamp >= start && record.timestamp <= end),
    yearlyPfandOverview,
    spiritById: Object.fromEntries(products.filter((p) => p.spiritType).map((p) => [p.id, p.spiritType!])),
  });
  const exportReport = () => void exportJournalPdf(reportData());
  const printReport = () => openJournalPrintDialog(reportData());
  // Excel: dieselben gefilterten Bons und Summen wie Anzeige, Druck und PDF.
  const exportExcel = () => {
    const data = reportData();
    void exportJournalExcel({
      title: summaryTitle, location: sessionLocationLabel, period: periodLabel, exportedBy: currentStaff?.name,
      transactions: financialTx, itemTransactions: viewTx, categories, sort: journalSort, stats,
      fileName: data.fileName ?? 'Journal',
    }).catch((error: unknown) => alert('Excel-Export fehlgeschlagen: ' + (error instanceof Error ? error.message : String(error))));
  };
  const visibleDailyCloses = useMemo(() => {
    const search = journalSearch.trim().toLocaleLowerCase('de-DE');
    const receiptNumber = (session: CashSession) => session.dailyCloseReceiptNumber ?? null;
    const searchableText = (session: CashSession) => {
      const at = session.dailyCloseFinalizedAt ?? session.closedAt ?? session.openedAt;
      const receipt = formatDailyCloseReceiptNumber(receiptNumber(session) ?? undefined, session.dailyCloseReceiptLocation ?? session.location, at, session.dailyCloseReceiptYear) ?? '';
      return [receipt, session.location, session.dailyCloseFinalizedByName, session.closedByName, formatDate(at), formatDateISO(at)].filter(Boolean).join(' ').toLocaleLowerCase('de-DE');
    };
    const archived = new Set(archive.map(sessionCloseArchiveKey));
    const sessions = [...archive, ...cashSessions.filter(session => !archived.has(sessionCloseArchiveKey(session)))];
    const matches = sessions.filter((session) => {
      if (!session.closed || session.discarded) return false;
      const at = session.closedAt ?? session.openedAt;
      if (at < start || at > end || (locationFilter !== 'all' && session.location !== locationFilter)) return false;
      if (dailyCloseStatus === 'numbered' && receiptNumber(session) === null) return false;
      if (dailyCloseStatus === 'pending' && receiptNumber(session) !== null) return false;
      return !search || searchableText(session).includes(search);
    });
    return matches.sort((a, b) => {
      const aAt = a.dailyCloseFinalizedAt ?? a.closedAt ?? a.openedAt;
      const bAt = b.dailyCloseFinalizedAt ?? b.closedAt ?? b.openedAt;
      if (journalSort === 'oldest') return aAt - bAt;
      if (journalSort === 'receiptAsc') return (receiptNumber(a) ?? Number.MAX_SAFE_INTEGER) - (receiptNumber(b) ?? Number.MAX_SAFE_INTEGER) || bAt - aAt;
      if (journalSort === 'receiptDesc') return (receiptNumber(b) ?? -1) - (receiptNumber(a) ?? -1) || bAt - aAt;
      if (journalSort === 'none') return 0;
      return bAt - aAt;
    });
  }, [archive, cashSessions, start, end, locationFilter, journalSearch, dailyCloseStatus, journalSort]);
  const closeReport = (session: CashSession) => closedSessionReport(session, transactions, categories, currentStaff?.name, stornos);
  const visibleCloseIds = new Set(visibleDailyCloses.map(session => session.id));
  const selectedCloseReports = visibleDailyCloses.filter((session) => (selectedCloseIds ?? visibleCloseIds).has(session.id)).map(closeReport);
  const toggleClose = (id: string) => setSelectedCloseIds((current) => {
    const next = new Set(current ?? visibleCloseIds); if (next.has(id)) next.delete(id); else next.add(id); return next;
  });
  const toggleAllCloses = () => setSelectedCloseIds((current) => {
    const next = new Set(current ?? visibleCloseIds);
    const allVisibleSelected = visibleDailyCloses.length > 0 && visibleDailyCloses.every((session) => next.has(session.id));
    if (allVisibleSelected) visibleDailyCloses.forEach((session) => next.delete(session.id));
    else visibleDailyCloses.forEach((session) => next.add(session.id));
    return next;
  });
  const selectedCloseFileName = `Tagesabschluesse_${locationFilter === 'all' ? 'Alle-Standorte' : locationFilter}_${formatDateISO(start)}_bis_${formatDateISO(end)}.pdf`;
  const exportSelectedCloses = () => void exportJournalPdfBatch(selectedCloseReports, selectedCloseFileName);
  const printSelectedCloses = () => openJournalPrintBatch(selectedCloseReports);

  return (
    <div {...swipe} className="h-full overflow-y-auto overscroll-contain pb-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {groupMode === 'dailyClose' && archiveError && <p role="alert" className="text-sm text-amber-500">{archiveError}</p>}
        <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">{groupMode === 'dailyClose' ? 'Tagesabschlüsse' : headerLabel.split(' (')[0]} · {sessionLocationLabel}
          <span className="block text-xs font-semibold text-gray-500 dark:text-gray-400 sm:inline sm:pl-2 sm:text-sm">{periodHeading}</span></h2>
        <div className="flex gap-2">
          <button
            onClick={groupMode === 'dailyClose' ? exportSelectedCloses : exportReport}
            disabled={groupMode === 'dailyClose' && selectedCloseReports.length === 0}
            className="flex items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            <FileDown className="h-3.5 w-3.5" /> PDF-Export
          </button>
          {groupMode !== 'dailyClose' && <button onClick={exportExcel}
            className="flex items-center gap-1.5 rounded-xl border border-emerald-600 bg-white px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:border-emerald-500 dark:bg-gray-800 dark:text-emerald-300 dark:hover:bg-gray-700">
            <FileDown className="h-3.5 w-3.5" /> Excel-Export
          </button>}
          <button
            onClick={groupMode === 'dailyClose' ? printSelectedCloses : printReport}
            disabled={groupMode === 'dailyClose' && selectedCloseReports.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5" /> Drucken
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="analysis-buttons">
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Analyse:</span>
        {([['day', 'Tagesanalyse'], ['week', 'Wochenanalyse'], ['month', 'Monatsanalyse'], ['year', 'Jahresanalyse']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setAnalysisKind(k)}
            className="rounded-xl border border-indigo-400 bg-white px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 dark:border-indigo-500 dark:bg-gray-800 dark:text-indigo-300 dark:hover:bg-gray-700">{label}</button>
        ))}
      </div>
      {analysisKind && <AnalysisDialog transactions={transactions} stornos={stornos} categories={categories}
        initialLocation={locationFilter} initialKind={analysisKind}
        initialAnchor={period === 'day' || period === 'custom' ? new Date(customFrom + 'T12:00:00').getTime() : Date.now()}
        onClose={() => setAnalysisKind(null)} />}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <button type="button" aria-expanded={draft !== null} onClick={() => {
          setDateError('');
          setDraft(draft ? null : { ...selection, customFrom: formatDateGermanFromISO(customFrom), customTo: formatDateGermanFromISO(customTo) });
        }} className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-400 bg-slate-100 px-3 text-sm font-semibold dark:border-slate-600 dark:bg-slate-800">
          <Filter className="h-4 w-4" /> Filter <ChevronDown className="h-4 w-4" />
        </button>
        <DateNav value={navDay} onChange={showDay} max={today} lastSalesDay={lastSalesDay} />
      </div>

      {draft && <form onSubmit={closeFilter} aria-label="Filter" className="mb-4 space-y-4 rounded-2xl border border-slate-300 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[14rem] flex-1">Suchen
            <input value={draft.journalSearch} onChange={event => edit({ journalSearch: event.target.value })}
              placeholder={draft.groupMode === 'dailyClose' ? 'Belegnummer, Mitarbeiter …' : 'Artikel, Warengruppe, Mitarbeiter, Bar, Karte …'} className={journalInput} />
          </label>
          <button type="button" onClick={resetFilter}
            className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-400 bg-slate-100 px-4 text-sm font-semibold dark:border-slate-600 dark:bg-slate-800">
            <RotateCcw className="h-4 w-4" /> Reset
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label>Standort
            <select aria-label="Standort" value={draft.locationFilter} onChange={event => edit({ locationFilter: event.target.value as LocationFilter })} className={journalInput}>
              <option value="all">Alle Standorte</option><option value="Bregenz">Bregenz</option><option value="Friedrichshafen">Friedrichshafen</option>
            </select>
          </label>
          <label>Zeitraum
            <select aria-label="Zeitraum" value={draft.period} onChange={event => edit({ period: event.target.value as Period })} className={journalInput}>
              <option value="daily">Heute</option>
              {draft.period === 'day' && <option value="day">Tag: {draft.customFrom}</option>}
              <option value="weekly">Diese Woche</option>
              <option value="monthly">Dieser Monat</option><option value="yearly">Dieses Jahr</option>
              <option value="custom">Individueller Zeitraum</option>
            </select>
          </label>
          <label>Auswertung
            <select aria-label="Auswertung" value={draft.groupMode} onChange={event => {
              const mode = event.target.value as GroupMode;
              const options = journalSortOptions(mode);
              edit({ groupMode: mode, journalSort: options.some(option => option.value === draft.journalSort) ? draft.journalSort : options[0].value });
            }} className={journalInput}>
              {groupModes.map(option => <option key={option.mode} value={option.mode}>{option.label}</option>)}
            </select>
          </label>
          <label>Sortierung
            <select aria-label="Sortierung" value={draft.journalSort} onChange={event => edit({ journalSort: event.target.value as JournalSort })} className={journalInput}>
              {journalSortOptions(draft.groupMode).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          {draft.groupMode === 'dailyClose' && <label>Status
            <select aria-label="Status" value={draft.dailyCloseStatus} onChange={event => edit({ dailyCloseStatus: event.target.value as DailyCloseStatus })} className={journalInput}>
              <option value="all">Alle Belege</option><option value="numbered">Belegnummer vergeben</option><option value="pending">Belegnummer ausstehend</option>
            </select>
          </label>}
          {draft.period === 'custom' && <>
            <GermanDateField label="Von" value={draft.customFrom} onChange={customFrom => edit({ customFrom })} />
            <GermanDateField label="Bis" value={draft.customTo} onChange={customTo => edit({ customTo })} />
          </>}
        </div>
        {dateError && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">{dateError}</p>}
      </form>}

      {groupMode === 'dailyClose' ? (
        <DailyCloseListView sessions={visibleDailyCloses} selectedIds={selectedCloseIds ?? visibleCloseIds} onToggle={toggleClose} onToggleAll={toggleAllCloses} onOpen={(session) => setPreviewReport(closeReport(session))} />
      ) : <>
      {relevantSessions.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-4 rounded-2xl border border-gray-200 bg-white px-4 py-2.5 text-sm shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="flex items-center gap-1.5 text-gray-600 dark:text-gray-400">
            <MapPin className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span className="font-medium">{sessionLocationLabel}</span>
          </div>
          <div className="text-gray-600 dark:text-gray-400">
            Anfangsbestand: <span className="font-bold text-gray-900 dark:text-gray-100">{formatCurrency(totalOpeningBalance)}</span>
          </div>
          <div className="text-gray-600 dark:text-gray-400">
            Kassen gesamt: <span className="font-bold text-gray-900 dark:text-gray-100">{relevantSessions.length}</span>
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">Eine Kasse zählt am Tag ihrer Eröffnung, auch wenn sie über Mitternacht läuft.</div>
        </div>
      )}

      <div style={locationFilter === 'all' ? undefined : locationStyle(locationFilter)}
        className={`mb-3 overflow-hidden rounded-2xl border p-4 shadow-sm ${locationFilter === 'all'
          ? 'border-[#16a34a]/50 bg-gradient-to-r from-[#16a34a]/20 to-[#2563eb]/20'
          : 'border-[var(--loc-border)] bg-[var(--loc-soft)]'}`}>
        <div className="mb-2 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-green-600 dark:text-green-400" />
          <p className="text-sm font-bold text-green-700 dark:text-green-400">{summaryTitle}</p>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="flex items-center justify-between rounded-xl bg-white/70 px-3 py-2 dark:bg-gray-900/40">
            <span className="text-xs text-green-700 dark:text-green-400">Umsatz (ohne Pfand)</span>
            <span className="text-base font-bold text-green-700 dark:text-green-400">{formatCurrency(stats.total)}</span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-white/70 px-3 py-2 dark:bg-gray-900/40">
            <span className="text-xs text-green-700 dark:text-green-400">Netto-Umsatz (inkl. Pfand)</span>
            <span className="text-base font-bold text-green-700 dark:text-green-400">{formatCurrency(stats.totalNet)}</span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-white/70 px-3 py-2 dark:bg-gray-900/40">
            <span className="text-xs text-green-700 dark:text-green-400">Enthaltene MwSt (inkl. Pfand)</span>
            <span className="text-base font-bold text-green-700 dark:text-green-400">{formatCurrency(stats.totalTax)}</span>
          </div>
        </div>
      </div>

      {locationFilter === 'all' && (byLocation.Bregenz.bons > 0 || byLocation.Friedrichshafen.bons > 0) && (
        <p className="mb-3 rounded-xl border border-gray-200 bg-white/60 px-3 py-2 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-300" data-testid="location-split">
          Davon: <span className="font-semibold" style={{ color: LOCATION_COLORS.Bregenz.strong }}>Bregenz</span> <strong>{formatCurrency(byLocation.Bregenz.revenue)}</strong> ({byLocation.Bregenz.bons} Bons) · <span className="font-semibold" style={{ color: LOCATION_COLORS.Friedrichshafen.strong }}>Friedrichshafen</span> <strong>{formatCurrency(byLocation.Friedrichshafen.revenue)}</strong> ({byLocation.Friedrichshafen.bons} Bons)
        </p>
      )}
      {breakdown.stornoCount > 0 && (
        <p className="mb-3 rounded-xl border border-gray-200 bg-white/60 px-3 py-2 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-300">
          Rechnung: Verkäufe {formatCurrency(breakdown.sales)} ({breakdown.salesCount} Bons{breakdown.pfandOnlyCount > 0 ? `, davon ${breakdown.pfandOnlyCount} reine Pfand-Bons ohne Umsatz` : ''}) {breakdown.stornoSum < 0 ? '−' : '+'} Stornos {formatCurrency(Math.abs(breakdown.stornoSum))} ({breakdown.stornoCount}) = Umsatz {formatCurrency(stats.total)} (ohne Pfand).
          {breakdown.earlierCount > 0 && ` Davon betreffen ${breakdown.earlierCount} Stornos Bons aus der Zeit vor diesem Zeitraum (${formatCurrency(breakdown.earlierSum)}): Storno zählt am Stornotag, daher kann der Umsatz auch negativ werden.`}
        </p>
      )}

      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-6">
        <StatCard label="Umsatz (ohne Pfand)" value={formatCurrency(stats.total)} icon={<TrendingUp className="h-4 w-4" />} color="text-blue-600 dark:text-blue-400" />
        <StatCard label="Netto (inkl. Pfand)" value={formatCurrency(stats.totalNet)} icon={<Euro className="h-4 w-4" />} color="text-gray-600 dark:text-gray-400" />
        {sortedRateKeys(taxByRateMap).map((rate) => (
          <StatCard key={rate} label={`MwSt ${rate}%`} value={formatCurrency(stats.taxByRate[rate] ?? 0)} icon={<Receipt className="h-4 w-4" />} color={isReducedRate(rate) ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'} />
        ))}
        {Math.abs(stats.pfandTax) >= 0.005 && (
          <StatCard label="davon MwSt auf Pfand" value={formatCurrency(stats.pfandTax)} icon={<Recycle className="h-4 w-4" />} color="text-teal-600 dark:text-teal-400" />
        )}
        {stats.pfandCollected > 0 && (
          <StatCard label="Pfand eingenommen" value={formatCurrency(stats.pfandCollected)} icon={<Recycle className="h-4 w-4" />} color="text-teal-600 dark:text-teal-400" />
        )}
        {stats.pfandReturned > 0 && (
          <StatCard label="Pfand retourniert" value={formatCurrency(stats.pfandReturned)} icon={<Recycle className="h-4 w-4" />} color="text-amber-600 dark:text-amber-400" />
        )}
        {stats.pfandCollected > 0 || stats.pfandReturned > 0 ? (
          <StatCard
            label="Pfand-Saldo"
            value={`${stats.pfandSaldo > 0 ? '+' : ''}${formatCurrency(stats.pfandSaldo)}`}
            icon={<Recycle className="h-4 w-4" />}
            color="text-blue-600 dark:text-blue-400"
            valueClass={stats.pfandSaldo < 0 ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}
          />
        ) : null}
        <StatCard label="Verkäufe" value={String(stats.count)} icon={<Receipt className="h-4 w-4" />} color="text-green-600 dark:text-green-400" />
        {filteredStornos.length > 0 && <StatCard label="Stornos" value={String(filteredStornos.length)} icon={<Receipt className="h-4 w-4" />} color="text-red-600 dark:text-red-400" />}
      </div>

      <div>
        {financialTx.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-gray-400 dark:text-gray-500">
            <Receipt className="h-12 w-12" />
            <p className="text-sm">Keine Verkäufe im gewählten Zeitraum für {locationFilter === 'all' ? 'die gewählten Standorte' : locationFilter}</p>
          </div>
        ) : groupMode === 'category' ? (
          <CategoryGroupView transactions={viewTx} categories={categories} sort={journalSort} />
        ) : groupMode === 'article' ? (
          <ArticleGroupView transactions={viewTx} sort={journalSort} products={products} />
        ) : groupMode === 'tax' ? (
          <TaxClassView transactions={viewTx} sort={journalSort} />
        ) : groupMode === 'bestseller' ? (
          <BestsellerView transactions={viewTx} categories={categories} sort={journalSort} />
        ) : (
          <TransactionListView transactions={financialTx} sort={journalSort} />
        )}
      </div>
      {filteredStornos.length > 0 && (
        <section className="mt-4 rounded-2xl border border-red-300 bg-white p-3 dark:border-red-900/60 dark:bg-slate-800">
          <h3 className="mb-2 text-sm font-bold text-red-700 dark:text-red-300">Stornobelege – dokumentierte Gegenbuchungen ({filteredStornos.length})</h3>
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {[...filteredStornos].sort((a,b)=>b.timestamp-a.timestamp).map((record) => (
              <div key={record.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 p-3 text-xs dark:border-red-950/80">
                <div className="min-w-0 flex-1">
                  <strong>{formatDate(record.timestamp)} {formatTime(record.timestamp)} · {record.paymentMethod === 'cash' ? 'Bar' : 'Karte'} · {formatCurrency(-record.grossAmount)}</strong>
                  <p className="mt-1 break-words text-slate-600 dark:text-slate-300">Originalbon vom {formatDate(record.originalSnapshot.timestamp)} {formatTime(record.originalSnapshot.timestamp)} ({record.originalTransactionId}) · {record.employeeName} · {record.reason}</p>
                </div>
                <button type="button" onClick={() => { void exportStornoDocument(record); }}
                  className="flex min-h-10 items-center gap-1 rounded-lg border border-red-400 px-3 py-2 font-semibold text-red-700 dark:text-red-300">
                  <FileDown className="h-4 w-4" /> Storno-PDF
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      </>}
      {previewReport && <JournalPreviewDialog data={previewReport} onClose={() => setPreviewReport(null)} />}
    </div>
  );
}

const journalInput = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-950 focus-visible:outline focus-visible:outline-blue-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

function GermanDateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const parsed = parseGermanDate(value);
  function openPicker() {
    if (!picker.current) return;
    try { picker.current.showPicker(); }
    catch { picker.current.focus(); }
  }

  // Ein Feld, ein Kalender-Button: Datum tippen (TT.MM.JJJJ) oder über den Kalender wählen.
  return <div className="relative">
    <label className="block">
      {label}
      <input type="text" inputMode="decimal" placeholder="TT.MM.JJJJ" value={value}
        onChange={event => onChange(event.target.value)}
        onBlur={() => { if (parsed) onChange(formatDateGermanFromISO(parsed)); }}
        className={journalInput + ' pr-12'} />
    </label>
    <input ref={picker} type="date" aria-label={label + ' im Kalender'} tabIndex={-1} value={parsed ?? ''}
      onChange={event => { if (event.target.value) onChange(formatDateGermanFromISO(event.target.value)); }}
      className="pointer-events-none absolute bottom-0 right-0 h-11 w-11 opacity-0" />
    <button type="button" onClick={openPicker} aria-label={'Kalender öffnen: ' + label}
      className="absolute bottom-0 right-0 flex h-11 w-11 items-center justify-center rounded-r-lg text-blue-700 dark:text-blue-300">
      <CalendarDays className="h-5 w-5" />
    </button>
  </div>;
}

function DailyCloseListView({ sessions, selectedIds, onToggle, onToggleAll, onOpen }: { sessions: CashSession[]; selectedIds: Set<string>; onToggle: (id: string) => void; onToggleAll: () => void; onOpen: (session: CashSession) => void }) {
  const grouped = sessions.reduce<Record<string, CashSession[]>>((all, session) => {
    (all[session.location] ??= []).push(session); return all;
  }, {});
  const allVisibleSelected = sessions.length > 0 && sessions.every((session) => selectedIds.has(session.id));
  if (sessions.length === 0) return <div className="flex flex-col items-center justify-center gap-2 py-16 text-gray-400 dark:text-gray-500"><ClipboardCheck className="h-12 w-12" /><p className="text-sm">Keine Tagesabschlüsse im gewählten Zeitraum.</p></div>;
  return <div className="space-y-5">
    <div className="flex items-center justify-between rounded-2xl border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
      <div><p className="font-semibold text-gray-900 dark:text-gray-100">Abschlüsse auswählen</p><p className="text-xs text-gray-500">PDF-Export und Druck fassen die ausgewählten Belege in einer Datei zusammen.</p></div>
      <button onClick={onToggleAll} className="rounded-lg border border-blue-300 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-900/30">{allVisibleSelected ? 'Auswahl aufheben' : 'Alle sichtbaren auswählen'}</button>
    </div>
    {(['Friedrichshafen', 'Bregenz'] as const).map((location) => grouped[location]?.length ? <section key={location}>
      <h3 className={`mb-2 text-sm font-bold ${location === 'Bregenz' ? 'text-green-700 dark:text-green-400' : 'text-blue-700 dark:text-blue-400'}`}>{location}</h3>
      <div className="space-y-2">{grouped[location].map((session) => {
        const at = session.dailyCloseFinalizedAt ?? session.closedAt ?? session.openedAt;
        const receipt = formatDailyCloseReceiptNumber(session.dailyCloseReceiptNumber, session.dailyCloseReceiptLocation ?? session.location, at, session.dailyCloseReceiptYear) ?? 'Belegnummer wird synchronisiert';
        return <div key={session.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <button aria-label="Abschluss auswählen" onClick={() => onToggle(session.id)} className="text-blue-600 dark:text-blue-400">{selectedIds.has(session.id) ? <CheckSquare className="h-5 w-5" /> : <Square className="h-5 w-5" />}</button>
          <div className="min-w-[190px] flex-1"><p className="font-semibold text-gray-900 dark:text-gray-100">{receipt}</p><p className="text-xs text-gray-500">{formatDate(at)} · {formatTime(at)} Uhr · abgeschlossen von {session.dailyCloseFinalizedByName ?? session.closedByName ?? 'Unbekannt'}</p></div>
          <div className="text-right text-xs text-gray-500">Kassenbestand <p className="text-sm font-bold text-gray-900 dark:text-gray-100">{formatCurrency(session.closingBalance ?? 0)}</p></div>
          <div className={`text-right text-xs ${Math.abs(session.difference ?? 0) > 0.009 ? 'text-rose-600 dark:text-rose-400' : 'text-green-700 dark:text-green-400'}`}>Differenz <p className="text-sm font-bold">{formatCurrency(session.difference ?? 0)}</p></div>
          <button onClick={() => onOpen(session)} className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"><Eye className="h-3.5 w-3.5" /> Bericht</button>
        </div>;
      })}</div>
    </section> : null)}</div>;
}

const NO_SORT = { value: 'none' as JournalSort, label: 'Keine Sortierung' };
function journalSortOptions(mode: GroupMode): { value: JournalSort; label: string }[] {
  return [NO_SORT, ...journalSortChoices(mode)];
}
function journalSortChoices(mode: GroupMode): { value: JournalSort; label: string }[] {
  if (mode === 'dailyClose') return [
    { value: 'newest', label: 'Neueste zuerst' }, { value: 'oldest', label: 'Älteste zuerst' },
    { value: 'receiptAsc', label: 'Belegnummer aufsteigend' }, { value: 'receiptDesc', label: 'Belegnummer absteigend' },
  ];
  if (mode === 'transaction') return [
    { value: 'newest', label: 'Neueste zuerst' }, { value: 'oldest', label: 'Älteste zuerst' },
    { value: 'amountHigh', label: 'Betrag: hoch nach niedrig' }, { value: 'amountLow', label: 'Betrag: niedrig nach hoch' },
  ];
  if (mode === 'tax') return [
    { value: 'nameAsc', label: 'Steuersatz aufsteigend' }, { value: 'nameDesc', label: 'Steuersatz absteigend' },
    { value: 'amountHigh', label: 'Umsatz: hoch nach niedrig' }, { value: 'amountLow', label: 'Umsatz: niedrig nach hoch' },
  ];
  return [
    { value: 'amountHigh', label: 'Umsatz: hoch nach niedrig' }, { value: 'amountLow', label: 'Umsatz: niedrig nach hoch' },
    { value: 'quantityHigh', label: 'Menge: hoch nach niedrig' }, { value: 'quantityLow', label: 'Menge: niedrig nach hoch' },
    { value: 'nameAsc', label: 'Name A–Z' }, { value: 'nameDesc', label: 'Name Z–A' },
  ];
}

function StatCard({ label, value, icon, color, valueClass }: { label: string; value: string; icon: React.ReactNode; color: string; valueClass?: string }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-2.5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div className={`mb-0.5 flex items-center gap-1.5 ${color}`}>
        {icon}
        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</span>
      </div>
      <p className={`text-lg font-bold ${valueClass ?? 'text-gray-900 dark:text-gray-100'}`}>{value}</p>
    </div>
  );
}

// ---- 1. Warengruppen view ----

function CategoryGroupView({ transactions, categories, sort }: { transactions: Transaction[]; categories: Category[]; sort: JournalSort }) {
  const groups = useMemo(() => {
    const map = new Map<string, { cat: Category | null; label: string; total: number; count: number; pfand: number; items: { name: string; price: number; quantity: number; taxRate: number; timestamp: number; pfand: number }[] }>();
    for (const tx of transactions) {
      for (const item of tx.items) {
        if (isTaxFreeItem(item)) continue;
        const cat = categories.find((c) => c.id === item.categoryId) ?? null;
        const key = item.categoryId;
        if (!map.has(key)) map.set(key, { cat, label: cat?.name ?? 'Unbekannt', total: 0, count: 0, pfand: 0, items: [] });
        const g = map.get(key)!;
        g.total += item.price * item.quantity;
        g.count += item.quantity;
        g.pfand += item.pfand;
        g.items.push({ name: item.name, price: item.price, quantity: item.quantity, taxRate: isTaxFreeItem(item) ? 0 : item.taxRate, timestamp: tx.timestamp, pfand: item.pfand });
      }
    }
    return [...map.values()].sort((a, b) => compareJournalRows(a, b, sort));
  }, [transactions, categories, sort]);

  return (
    <div className="space-y-3">
      {groups.map((g) => (
        <CategoryGroupCard key={g.cat?.id ?? g.label} cat={g.cat} label={g.label} total={g.total} count={g.count} pfand={g.pfand} items={g.items} />
      ))}
    </div>
  );
}

function CategoryGroupCard({ cat, label, total, count, pfand, items }: {
  cat: Category | null; label: string; total: number; count: number; pfand: number;
  items: { name: string; price: number; quantity: number; taxRate: number; timestamp: number; pfand: number }[];
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <button onClick={() => setExpanded(!expanded)} className="flex w-full items-center justify-between p-3 text-left">
        <div className="flex items-center gap-3">
          <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${cat ? `bg-gradient-to-br ${cat.color}` : 'bg-gray-200 dark:bg-gray-700'} text-white`}>
            <DynamicIcon name={cat?.icon ?? 'Package'} className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{label}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">{count} verkaufte Artikel{pfand > 0 && ` · Pfand ${formatCurrency(pfand)}`}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-lg font-bold text-gray-900 dark:text-gray-100">{formatCurrency(total)}</span>
          {expanded ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
        </div>
      </button>
      {expanded && (
        <div className="border-t border-gray-100 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/40">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-gray-400">
                <th className="pb-1 text-left font-medium">Artikel</th>
                <th className="pb-1 text-right font-medium">Einzelpreis</th>
                <th className="pb-1 text-right font-medium">Menge</th>
                <th className="pb-1 text-right font-medium">Summe</th>
                <th className="pb-1 pl-2 text-right font-medium">MwSt</th>
                <th className="pb-1 pl-2 text-right font-medium">Datum/Zeit</th>
              </tr>
            </thead>
            <tbody>
              {items.sort((a, b) => b.timestamp - a.timestamp).map((item, i) => (
                <tr key={i} className="text-gray-600 dark:text-gray-400">
                  <td className="py-1">{item.name}</td>
                  <td className="py-1 text-right">{formatCurrency(item.price)}</td>
                  <td className="py-1 text-right">{item.quantity}</td>
                  <td className="py-1 text-right">{formatCurrency(item.price * item.quantity)}</td>
                  <td className="py-1 pl-2 text-right text-xs">{item.taxRate === 0 ? 'steuerfrei' : `${item.taxRate}%`}</td>
                  <td className="py-1 pl-2 text-right text-xs">{formatDate(item.timestamp)} {formatTime(item.timestamp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---- 2. Einzelartikel view ----

function ArticleGroupView({ transactions, sort, products = NO_PRODUCTS }: { transactions: Transaction[]; sort: JournalSort; products?: Product[] }) {
  const spiritById = useMemo(() => new Map(products.map((p) => [p.id, p.spiritType])), [products]);
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; spirit?: Product['spiritType']; total: number; count: number; price: number; taxRate: number; pfand: number; instances: { quantity: number; timestamp: number }[] }>();
    for (const tx of transactions) {
      for (const item of tx.items) {
        if (item.isPfandRetoure) continue;
        const key = `${item.productId}-${item.name}`;
        if (!map.has(key)) map.set(key, { name: item.name, spirit: spiritById.get(item.productId), total: 0, count: 0, price: item.price, taxRate: isTaxFreeItem(item) ? 0 : item.taxRate, pfand: 0, instances: [] });
        const g = map.get(key)!;
        g.total += item.price * item.quantity;
        g.count += item.quantity;
        g.pfand += item.pfand;
        g.instances.push({ quantity: item.quantity, timestamp: tx.timestamp });
      }
    }
    return [...map.values()].sort((a, b) => compareJournalRows(a, b, sort));
  }, [transactions, sort, spiritById]);

  return (
    <div className="space-y-2">
      {groups.map((g, i) => (
        <ArticleGroupCard key={i} spirit={g.spirit} name={g.name} total={g.total} count={g.count} price={g.price} taxRate={g.taxRate} pfand={g.pfand} instances={g.instances} />
      ))}
    </div>
  );
}

function ArticleGroupCard({ spirit, name, total, count, price, taxRate, pfand, instances }: {
  spirit?: Product['spiritType']; name: string; total: number; count: number; price: number; taxRate: number; pfand: number;
  instances: { quantity: number; timestamp: number }[];
}) {
  const [expanded, setExpanded] = useState(false);
  const firstTime = instances.length > 0 ? Math.min(...instances.map((i) => i.timestamp)) : 0;
  const lastTime = instances.length > 0 ? Math.max(...instances.map((i) => i.timestamp)) : 0;
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <button onClick={() => setExpanded(!expanded)} className="flex w-full items-center justify-between p-3 text-left">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-900/30">
            <Package className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {name.split(' + ')[0]}
              {name.includes(' + ') && <span className="ml-1 rounded bg-amber-600 px-1.5 py-px text-[10px] font-bold text-white">+ {name.split(' + ').slice(1).join(' + ')}</span>}
              {spirit && <span className="ml-1 inline-block align-middle"><SpiritBadge kind={spirit} /></span>}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {count}× verkauft · {formatCurrency(price)}/Stück · {taxRate === 0 ? 'steuerfrei' : `${taxRate}% MwSt`}{pfand > 0 ? ` · Pfand ${formatCurrency(pfand)}` : ''}
              {instances.length > 1 && ` · ${formatDate(firstTime)} ${formatTime(firstTime)} bis ${formatDate(lastTime)} ${formatTime(lastTime)}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-lg font-bold text-gray-900 dark:text-gray-100">{formatCurrency(total)}</span>
          {expanded ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
        </div>
      </button>
      {expanded && (
        <div className="border-t border-gray-100 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/40">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-gray-400">
                <th className="pb-1 text-left font-medium">Datum</th>
                <th className="pb-1 text-left font-medium">Uhrzeit</th>
                <th className="pb-1 text-right font-medium">Menge</th>
                <th className="pb-1 text-right font-medium">Summe</th>
              </tr>
            </thead>
            <tbody>
              {instances.sort((a, b) => b.timestamp - a.timestamp).map((inst, i) => (
                <tr key={i} className="text-gray-600 dark:text-gray-400">
                  <td className="py-1">{formatDate(inst.timestamp)}</td>
                  <td className="py-1">{formatTime(inst.timestamp)}</td>
                  <td className="py-1 text-right">{inst.quantity}</td>
                  <td className="py-1 text-right">{formatCurrency(price * inst.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---- 3. MwSt-Klassen view ----

function TaxClassView({ transactions, sort }: { transactions: Transaction[]; sort: JournalSort }) {
  const data = useMemo(() => {
    const empty = () => ({ gross: 0, net: 0, tax: 0, count: 0, pfandGross: 0, pfandNet: 0, pfandTax: 0 });
    const map = new Map<number, ReturnType<typeof empty>>();
    for (const tx of transactions) {
      for (const item of tx.items) {
        // Pfand-USt (ab 17.11.2026) zuerst, auch fuer steuerfreie Retoure-Zeilen.
        if (item.pfandTaxRate !== undefined && item.pfandTax !== undefined) {
          const p = map.get(item.pfandTaxRate) ?? empty();
          p.pfandGross += item.pfand; p.pfandNet += item.pfandNet ?? 0; p.pfandTax += item.pfandTax;
          map.set(item.pfandTaxRate, p);
        }
        if (isTaxFreeItem(item)) continue;
        const rate = item.taxRate;
        const gross = item.price * item.quantity;
        const net = item.netPrice;
        const tax = item.taxAmount;
        const g = map.get(rate) ?? empty();
        g.gross += gross; g.net += net; g.tax += tax; g.count += item.quantity;
        map.set(rate, g);
      }
    }
    return [...map.entries()].sort(([aRate, a], [bRate, b]) => {
      if (sort === 'amountHigh') return b.gross - a.gross;
      if (sort === 'amountLow') return a.gross - b.gross;
      return sort === 'nameDesc' ? bRate - aRate : aRate - bRate;
    });
  }, [transactions, sort]);

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-12 text-gray-400 dark:text-gray-500">
        <Euro className="h-12 w-12" />
        <p className="text-sm">Keine steuerpflichtigen Umsätze im Zeitraum</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {data.map(([rate, d]) => (
        <TaxClassCard key={rate} rate={rate} gross={d.gross} net={d.net} tax={d.tax} count={d.count}
          pfandGross={d.pfandGross} pfandNet={d.pfandNet} pfandTax={d.pfandTax} />
      ))}
    </div>
  );
}

function TaxClassCard({ rate, gross, net, tax, count, pfandGross = 0, pfandNet = 0, pfandTax = 0 }: { rate: number; gross: number; net: number; tax: number; count: number; pfandGross?: number; pfandNet?: number; pfandTax?: number }) {
  const hasPfand = Math.abs(pfandGross) >= 0.005 || Math.abs(pfandTax) >= 0.005;
  const reduced = isReducedRate(rate);
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div className="mb-3 flex items-center gap-2">
        <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${reduced ? 'bg-amber-50 dark:bg-amber-900/30' : 'bg-rose-50 dark:bg-rose-900/30'}`}>
          <Euro className={`h-5 w-5 ${reduced ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'}`} />
        </div>
        <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">MwSt {rate}%</h3>
      </div>
      <div className="space-y-1.5">
        <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400"><span>Bruttoumsatz</span><span className="font-medium">{formatCurrency(gross)}</span></div>
        <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400"><span>Nettoumsatz</span><span className="font-medium">{formatCurrency(net)}</span></div>
        <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400"><span>MwSt-Anteil ({rate}%)</span><span className="font-medium">{formatCurrency(tax)}</span></div>
        <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400"><span>Verkaufte Menge</span><span className="font-medium">{count}</span></div>
        {hasPfand && <>
          <div className="mt-1 flex justify-between border-t border-gray-200 pt-1.5 text-sm text-teal-700 dark:border-gray-700 dark:text-teal-300"><span>Pfand-Saldo brutto</span><span className="font-medium">{formatCurrency(pfandGross)}</span></div>
          <div className="flex justify-between text-sm text-teal-700 dark:text-teal-300"><span>Pfand-Saldo netto</span><span className="font-medium">{formatCurrency(pfandNet)}</span></div>
          <div className="flex justify-between text-sm text-teal-700 dark:text-teal-300"><span>MwSt auf Pfand ({rate}%)</span><span className="font-medium">{formatCurrency(pfandTax)}</span></div>
          <div className="flex justify-between border-t border-gray-200 pt-1.5 text-sm font-bold text-gray-900 dark:border-gray-700 dark:text-gray-100"><span>MwSt {rate}% gesamt</span><span>{formatCurrency(tax + pfandTax)}</span></div>
        </>}
      </div>
    </div>
  );
}

// ---- 4. Bestseller view ----

function BestsellerView({ transactions, categories, sort }: { transactions: Transaction[]; categories: Category[]; sort: JournalSort }) {
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number; categoryId: string }>();
    for (const tx of transactions) {
      for (const item of tx.items) {
        if (item.isPfandRetoure) continue;
        const key = `${item.productId}-${item.name}`;
        if (!map.has(key)) map.set(key, { name: item.name, count: 0, total: 0, categoryId: item.categoryId });
        const g = map.get(key)!;
        g.count += item.quantity;
        g.total += item.price * item.quantity;
      }
    }
    return [...map.values()].sort((a, b) => compareJournalRows(a, b, sort === 'none' ? 'quantityHigh' : sort));
  }, [transactions, sort]);

  const maxCount = groups.length > 0 ? Math.max(...groups.map((g) => g.count)) : 1;

  return (
    <div className="space-y-2">
      {groups.map((g, i) => {
        const cat = categories.find((c) => c.id === g.categoryId);
        const isTop = i < 3 && groups.length > 3;
        const isLow = i >= groups.length - 2 && groups.length > 3 && g.count <= maxCount * 0.2;
        return (
          <div key={i} className={`flex items-center gap-3 rounded-2xl border p-3 shadow-sm ${
            isTop ? 'border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-900/20' :
            isLow ? 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20' :
            'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
          }`}>
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold ${
              isTop ? 'bg-green-600 text-white' : isLow ? 'bg-red-500 text-white' : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
            }`}>
              {i + 1}
            </div>
            <div className="flex-1 min-w-0">
              <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{g.name}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">{cat?.name ?? '—'} · {g.count}× verkauft</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="hidden h-6 w-32 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700 sm:block">
                <div className={`h-full rounded-full ${isTop ? 'bg-green-500' : isLow ? 'bg-red-400' : 'bg-blue-500'}`} style={{ width: `${(g.count / maxCount) * 100}%` }} />
              </div>
              <span className="text-sm font-bold text-gray-900 dark:text-gray-100">{formatCurrency(g.total)}</span>
              {isTop && <Trophy className="h-4 w-4 text-green-600 dark:text-green-400" />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---- 5. Einzel-Bons / Transaktionen ----

function TransactionListView({ transactions, sort }: { transactions: Transaction[]; sort: JournalSort }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const sorted = [...transactions].sort((a, b) => compareJournalTransactions(a, b, sort));

  return (
    <div className="space-y-2">
      {sorted.map((tx) => {
        const reversal = (tx as Partial<StornoJournalTransaction>).isStornoProjection === true
          ? tx as StornoJournalTransaction : null;
        const taxMap = getTaxByRate(tx);
        const taxLine = sortedRateKeys(taxMap).map((r) => `MwSt ${r}%: ${formatCurrency(taxMap.get(r) ?? 0)}`).join(' · ');
        return (
          <div key={tx.id} className={`overflow-hidden rounded-2xl border bg-white shadow-sm dark:bg-gray-800 ${reversal ? 'border-red-400 dark:border-red-800' : 'border-gray-200 dark:border-gray-700'}`}>
            <button onClick={() => setExpanded(expanded === tx.id ? null : tx.id)} className="flex w-full items-center justify-between p-3 text-left">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-900/30">
                  <Clock className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div>
                  <p className={`text-sm font-semibold ${reversal ? 'text-red-700 dark:text-red-300' : 'text-gray-900 dark:text-gray-100'}`}>
                    {reversal ? 'STORNO · ' : ''}{formatDate(tx.timestamp)} · {formatTime(tx.timestamp)}
                  </p>
                  {reversal && <p className="max-w-sm break-words text-xs font-semibold text-red-700 dark:text-red-300">
                    Originalbon {reversal.stornoOriginalId} · Grund: {reversal.stornoReason}
                  </p>}
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {tx.items.length} Artikel · {taxLine || 'keine MwSt'}
                    {tx.totalPfand > 0 && ` · Pfand: ${formatCurrency(tx.totalPfand)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1">
                  {tx.paymentMethod === 'cash' ? <Banknote className="h-4 w-4 text-green-600 dark:text-green-400" /> : <CreditCard className="h-4 w-4 text-blue-600 dark:text-blue-400" />}
                </div>
                <span className={`text-lg font-bold ${reversal ? 'text-red-700 dark:text-red-300' : amountColor(tx.total, 'text-gray-900 dark:text-gray-100')}`}>{formatCurrency(tx.total)}</span>
                {expanded === tx.id ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
              </div>
            </button>
            {expanded === tx.id && (
              <div className="border-t border-gray-100 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/40">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-gray-400">
                      <th className="pb-1 text-left font-medium">Artikel</th>
                      <th className="pb-1 text-right font-medium">Einzelpreis</th>
                      <th className="pb-1 text-right font-medium">Menge</th>
                      <th className="pb-1 text-right font-medium">Summe</th>
                      <th className="pb-1 pl-2 text-right font-medium">Pfand</th>
                      <th className="pb-1 pl-2 text-right font-medium">MwSt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tx.items.map((item, i) => (
                      <tr key={i} className="text-gray-600 dark:text-gray-400">
                        <td className="py-1">{item.name}</td>
                        <td className="py-1 text-right">{formatCurrency(item.price)}</td>
                        <td className="py-1 text-right">{item.quantity}</td>
                        <td className="py-1 text-right">{formatCurrency(item.price * item.quantity)}</td>
                        <td className="py-1 pl-2 text-right text-xs">{item.pfand > 0 ? formatCurrency(item.pfand) : '—'}</td>
                        <td className="py-1 pl-2 text-right text-xs">{item.taxRate === 0 ? 'steuerfrei' : `${item.taxRate}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-2 space-y-0.5 border-t border-gray-200 pt-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
                  <div className="flex justify-between"><span>Netto (inkl. Pfand)</span><span>{formatCurrency(transactionNet(tx))}</span></div>
                  <div className="flex justify-between"><span>MwSt gesamt (inkl. Pfand)</span><span>{formatCurrency(transactionTax(tx))}</span></div>
                  {Math.abs(transactionPfandTax(tx)) >= 0.005 && <div className="flex justify-between"><span>davon MwSt auf Pfand</span><span>{formatCurrency(transactionPfandTax(tx))}</span></div>}
                  {tx.totalPfand > 0 && <div className="flex justify-between"><span>Pfand</span><span>{formatCurrency(tx.totalPfand)}</span></div>}
                  {tx.totalPfand > 0 && <div className="flex justify-between"><span>Pfand (eingenommen)</span><span>{formatCurrency(tx.totalPfand)}</span></div>}
                  <div className="flex justify-between font-bold text-gray-900 dark:text-gray-100"><span>Umsatz (ohne Pfand)</span><span>{formatCurrency(tx.subtotal)}</span></div>
                  <div className="flex justify-between font-bold text-gray-900 dark:text-gray-100"><span>Gesamt (Kassenbetrag)</span><span className={amountColor(tx.total)}>{formatCurrency(tx.total)}</span></div>
                  <div className="flex justify-between">
                    <span>Zahlart: {tx.items.every((item) => item.isPfandRetoure) ? 'PFANDAUSGABE' : tx.paymentMethod === 'cash' ? 'BAR' : 'KARTE'}</span>
                    {tx.paymentMethod === 'cash' && tx.amountPaid !== undefined && <span>Gegeben: {formatCurrency(tx.amountPaid)}</span>}
                  </div>
                  {tx.paymentMethod === 'cash' && tx.change !== undefined && tx.change > 0 && (
                    <div className="flex justify-between"><span>Rückgeld</span><span>{formatCurrency(tx.change)}</span></div>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
