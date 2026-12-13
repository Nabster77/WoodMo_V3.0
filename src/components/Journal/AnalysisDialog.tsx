import { useEffect, useMemo, useState } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Category, Transaction } from '@/types';
import type { StornoRecord } from '@/lib/stornoRules';
import { computeAnalysis, shiftAnchor, type AnalysisKind, type AnalysisLocation } from '@/lib/journalAnalysis';
import { formatCurrency } from '@/lib/format';

const KINDS: { kind: AnalysisKind; label: string }[] = [
  { kind: 'day', label: 'Tag' }, { kind: 'week', label: 'Woche' },
  { kind: 'month', label: 'Monat' }, { kind: 'year', label: 'Jahr' },
];

const qty = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n)}×`;

function duration(seconds: number | null): string {
  if (seconds === null) return '–';
  const m = Math.floor(seconds / 60), s = seconds % 60;
  return m ? `${m} Min ${s} s` : `${s} s`;
}

export function AnalysisDialog({ transactions, stornos, categories, initialLocation, initialKind, initialAnchor, onClose }: {
  transactions: readonly Transaction[]; stornos: readonly StornoRecord[]; categories: readonly Category[];
  initialLocation: AnalysisLocation; initialKind: AnalysisKind; initialAnchor: number; onClose: () => void;
}) {
  const [kind, setKind] = useState<AnalysisKind>(initialKind);
  const [anchor, setAnchor] = useState(initialAnchor);
  const [location, setLocation] = useState<AnalysisLocation>(initialLocation);
  const locationLabel = location === 'all' ? 'Alle Standorte' : location;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const a = useMemo(() => computeAnalysis(transactions, stornos, categories, kind, anchor, location), [transactions, stornos, categories, kind, anchor, location]);
  const split = useMemo(() => location !== 'all' ? null : (['Bregenz', 'Friedrichshafen'] as const).map((l) => ({ l, a: computeAnalysis(transactions, stornos, categories, kind, anchor, l) })), [transactions, stornos, categories, kind, anchor, location]);
  const nextBlocked = shiftAnchor(kind, anchor, 1) > Date.now() && a.end >= Date.now();
  const maxRev = Math.max(0.01, ...a.buckets.map((b) => Math.abs(b.revenue)));
  const maxQty = Math.max(1, ...a.articles.map((x) => Math.abs(x.revenue)));

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-3">
      <div className="my-2 w-full max-w-4xl rounded-2xl bg-white p-4 text-gray-900 shadow-xl dark:bg-gray-900 dark:text-gray-100">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">{a.title} · {locationLabel}</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">{a.rangeLabel} · nur Auswertung, es wird nichts verändert</p>
          </div>
          <button onClick={onClose} aria-label="Schließen" className="rounded-xl border border-gray-300 p-2 dark:border-gray-600"><X className="h-4 w-4" /></button>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          {KINDS.map((k) => (
            <button key={k.kind} onClick={() => setKind(k.kind)}
              className={`rounded-xl px-3 py-2 text-xs font-semibold ${kind === k.kind ? 'bg-blue-600 text-white' : 'border border-gray-300 dark:border-gray-600'}`}>{k.label}</button>
          ))}
          <select value={location} onChange={(e) => setLocation(e.target.value as AnalysisLocation)} aria-label="Standort"
            className="rounded-xl border border-gray-300 bg-white px-3 py-2 text-xs font-semibold dark:border-gray-600 dark:bg-gray-800">
            <option value="all">Alle Standorte</option><option value="Bregenz">Bregenz</option><option value="Friedrichshafen">Friedrichshafen</option>
          </select>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={() => setAnchor(shiftAnchor(kind, anchor, -1))} aria-label="Zurück" className="rounded-xl border border-gray-300 p-2 dark:border-gray-600"><ChevronLeft className="h-4 w-4" /></button>
            <button onClick={() => setAnchor(Date.now())} className="rounded-xl border border-gray-300 px-3 py-2 text-xs font-semibold dark:border-gray-600">Heute</button>
            <button disabled={nextBlocked} onClick={() => setAnchor(shiftAnchor(kind, anchor, 1))} aria-label="Weiter" className="rounded-xl border border-gray-300 p-2 disabled:opacity-40 dark:border-gray-600"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Card label="Umsatz (ohne Pfand)" value={formatCurrency(a.revenue)} />
          <Card label="Bons" value={String(a.bons)} />
          <Card label="Ø Bon" value={formatCurrency(a.avgBon)} />
          <Card label="Ø Abstand zwischen Bons" value={duration(a.avgGapSeconds)} />
          <Card label="Stornos" value={`${a.stornos} (${formatCurrency(a.stornoRevenue)})`} />
          <Card label="Pfand-Saldo" value={formatCurrency(a.pfandSaldo)} />
          <Card label="Umsatz Bar (ohne Pfand)" value={formatCurrency(a.payment.cash)} />
          <Card label="Umsatz Karte (ohne Pfand)" value={formatCurrency(a.payment.card)} />
        </div>
        {split && <p className="mb-2 text-xs text-gray-600 dark:text-gray-300">Davon: {split.map(({ l, a: x }, i) => <span key={l}>{i ? ' · ' : ''}{l} <strong>{formatCurrency(x.revenue)}</strong> ({x.bons} Bons)</span>)}</p>}
        <p className="mb-3 text-xs text-gray-600 dark:text-gray-300">
          Rechnung: Verkäufe {formatCurrency(a.salesRevenue)} {a.stornoRevenue < 0 ? '−' : '+'} Stornos {formatCurrency(Math.abs(a.stornoRevenue))} = {formatCurrency(a.revenue)}.
          Stornos zählen am Stornotag. Abstand: aufeinanderfolgende Bons je Standort und Tag, Pausen über 30 Minuten zählen nicht. Eine Suche im Journal wird in der Analyse nicht berücksichtigt.
        </p>

        <section className="mb-3 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
          <h3 className="mb-2 text-sm font-bold">{a.bucketTitle} ({a.bucketCount} Abschnitte)</h3>
          <div className="flex h-40 items-end gap-0.5" role="img" aria-label={a.bucketTitle}>
            {a.buckets.map((b, i) => (
              <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${b.label}: ${formatCurrency(b.revenue)} · ${b.bons} Bons`}>
                <div className={b.revenue < 0 ? 'w-full bg-red-500' : 'w-full bg-blue-500'} style={{ height: `${Math.max(1, Math.abs(b.revenue) / maxRev * 100)}%`, opacity: b.revenue === 0 ? 0.15 : 1 }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-0.5 text-[9px] text-gray-500">
            {a.buckets.map((b, i) => <span key={i} className="min-w-0 flex-1 truncate text-center">{b.label}</span>)}
          </div>
          <div className="mt-2 max-h-40 overflow-y-auto text-xs">
            <table className="w-full">
              <thead><tr className="text-left text-gray-500"><th>Abschnitt</th><th className="text-right">Bons</th><th className="text-right">Umsatz</th></tr></thead>
              <tbody>
                {a.buckets.map((b, i) => <tr key={i} className="border-t border-gray-100 dark:border-gray-800"><td>{b.label}</td><td className="text-right">{b.bons}</td><td className="text-right">{formatCurrency(b.revenue)}</td></tr>)}
                <tr className="border-t-2 border-gray-300 font-bold dark:border-gray-600"><td>Summe</td><td className="text-right">{a.buckets.reduce((s, b) => s + b.bons, 0)}</td><td className="text-right">{formatCurrency(a.buckets.reduce((s, b) => s + b.revenue, 0))}</td></tr>
              </tbody>
            </table>
          </div>
          <p className={`mt-1 text-xs font-semibold ${a.bucketsMatchTotal ? 'text-green-600' : 'text-red-600'}`}>
            {a.bucketsMatchTotal ? `Kontrolle ok: Summe der ${a.bucketCount} Abschnitte = Gesamtumsatz` : 'Kontrolle FEHLER: Summe der Abschnitte weicht vom Gesamtumsatz ab'}
          </p>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          <section className="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
            <h3 className="mb-2 text-sm font-bold">Warengruppen</h3>
            {a.groups.length === 0 ? <p className="text-xs text-gray-500">Keine Verkäufe im Zeitraum.</p> : a.groups.map((g) => (
              <div key={g.name} className="flex justify-between border-t border-gray-100 py-1 text-xs dark:border-gray-800"><span>{g.name} ({qty(g.quantity)})</span><strong>{formatCurrency(g.revenue)}</strong></div>
            ))}
          </section>
          <section className="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
            <h3 className="mb-2 text-sm font-bold">Was wurde verkauft (nach Umsatz)</h3>
            <div className="max-h-72 overflow-y-auto">
              {a.articles.length === 0 ? <p className="text-xs text-gray-500">Keine Verkäufe im Zeitraum.</p> : a.articles.map((x) => (
                <div key={x.name} className="border-t border-gray-100 py-1 text-xs dark:border-gray-800">
                  <div className="flex justify-between"><span className="truncate">{x.name}</span><span className="shrink-0 pl-2">{qty(x.quantity)} · <strong>{formatCurrency(x.revenue)}</strong></span></div>
                  <div className="h-1 rounded bg-gray-100 dark:bg-gray-800"><div className="h-1 rounded bg-blue-500" style={{ width: `${Math.max(1, Math.abs(x.revenue) / maxQty * 100)}%` }} /></div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-gray-200 px-3 py-2 dark:border-gray-700"><p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p><p className="text-sm font-bold">{value}</p></div>;
}
