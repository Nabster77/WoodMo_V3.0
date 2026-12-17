import { useEffect, useMemo, useState } from 'react';
import { X, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Category, Transaction } from '@/types';
import type { StornoRecord } from '@/lib/stornoRules';
import { computeAnalysis, shiftAnchor, type AnalysisKind, type AnalysisLocation } from '@/lib/journalAnalysis';
import { formatCurrency } from '@/lib/format';
import { LOCATION_COLORS } from '@/lib/locationColors';
import { fetchDayWeather, fetchRangeWeather, weatherDetails, summarizeRange, rangeWeatherText, weatherIso, type DayWeather, type WeatherLocation } from '@/lib/weather';

type ChartType = 'bar' | 'line' | 'pie';
const CHART_TYPES: { type: ChartType; label: string }[] = [{ type: 'bar', label: 'Balken' }, { type: 'line', label: 'Linie' }, { type: 'pie', label: 'Kreis' }];
const BLUE = LOCATION_COLORS.Bregenz.strong, GREEN = LOCATION_COLORS.Friedrichshafen.strong;
const PIE_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#9333ea', '#ef4444', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#a16207'];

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
  const [chartType, setChartType] = useState<ChartType>('bar');
  const [open, setOpen] = useState({ chart: true, table: false, groups: true, articles: false });
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => { setSel(null); }, [kind, anchor, location]);
  const toggle = (k: keyof typeof open) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const locationLabel = location === 'all' ? 'Alle Standorte' : location;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const a = useMemo(() => computeAnalysis(transactions, stornos, categories, kind, anchor, location), [transactions, stornos, categories, kind, anchor, location]);
  const split = useMemo(() => location !== 'all' ? null : (['Bregenz', 'Friedrichshafen'] as const).map((l) => ({ l, a: computeAnalysis(transactions, stornos, categories, kind, anchor, l) })), [transactions, stornos, categories, kind, anchor, location]);
  const nextBlocked = shiftAnchor(kind, anchor, 1) > Date.now() && a.end >= Date.now();
  // Nur Abschnitte zeigen, die schon stattgefunden haben (keine Zukunftstage); beim Tag nur die Stunden mit Verkäufen.
  const items = useMemo(() => {
    const now = Date.now();
    let list = a.buckets.map((b, i) => ({ ...b, i })).filter((b) => b.startTs <= now);
    if (kind === 'day') {
      const used = list.filter((b) => b.bons > 0 || b.revenue !== 0);
      list = used.length ? list.filter((b) => b.i >= used[0].i && b.i <= used[used.length - 1].i) : [];
    }
    return list;
  }, [a, kind]);
  const maxRev = Math.max(0.01, ...items.map((b) => Math.abs(b.revenue)));
  const unitName = kind === 'day' ? 'Stunde' : kind === 'year' ? 'Monat' : 'Tag';
  const unitPlural = kind === 'day' ? 'Stunden' : kind === 'year' ? 'Monate' : 'Tage';
  const periodName = kind === 'day' ? `am ${a.rangeLabel}` : kind === 'week' ? `(${a.rangeLabel})` : kind === 'month' ? `im ${new Date(a.start).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}` : String(new Date(a.start).getFullYear());
  const chartTitle = `Umsatz je ${unitName} ${periodName}${kind !== 'day' && items.length < a.buckets.length ? ' · bis heute' : ''}`;
  const axisCaption = kind === 'day' ? 'Uhrzeit (Stunde des Tages)' : kind === 'week' ? 'Wochentag' : kind === 'month' ? `Tag im ${new Date(a.start).toLocaleDateString('de-DE', { month: 'long' })}` : 'Monat';
  const selItem = items.find((b) => b.i === sel) ?? null;
  const best = items.reduce<(typeof items)[number] | null>((m, b) => (!m || b.revenue > m.revenue ? b : m), null);
  const avgPerUnit = kind !== 'day' && items.length ? a.revenue / items.length : null;
  const startISO = useMemo(() => weatherIso(new Date(a.start)), [a.start]);
  const endISO = useMemo(() => weatherIso(new Date(a.end)), [a.end]);
  const weatherLocations: WeatherLocation[] = location === 'all' ? ['Bregenz', 'Friedrichshafen'] : [location];
  const weatherKey = `${kind}|${startISO}|${endISO}|${weatherLocations.join(',')}`;
  const [weather, setWeather] = useState<{ key: string; rows: { l: WeatherLocation; day: DayWeather | null; range: DayWeather[] | null }[] } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all(weatherLocations.map(async (l) => kind === 'day'
      ? { l, day: await fetchDayWeather(l, startISO), range: null }
      : { l, day: null, range: await fetchRangeWeather(l, startISO, endISO) })).then((rows) => { if (live) setWeather({ key: weatherKey, rows }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weatherKey]);
  const todayIso = weatherIso(new Date());
  const periodDays = Math.max(0, Math.round((new Date((endISO < todayIso ? endISO : todayIso) + 'T12:00:00').getTime() - new Date(startISO + 'T12:00:00').getTime()) / 86400_000) + 1);
  const locColor = location === 'all' ? '#64748b' : LOCATION_COLORS[location].strong;
  const maxQty = Math.max(1, ...a.articles.map((x) => Math.abs(x.revenue)));

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-3">
      <div className="my-2 w-full max-w-4xl rounded-2xl bg-white p-4 text-gray-900 shadow-xl dark:bg-gray-900 dark:text-gray-100">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">{a.title} · <span style={{ color: location === 'all' ? undefined : locColor }}>{locationLabel}</span></h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">{a.rangeLabel} · nur Auswertung, es wird nichts verändert</p>
          </div>
          <button onClick={onClose} aria-label="Schließen" className="rounded-xl border border-gray-300 p-2 dark:border-gray-600"><X className="h-4 w-4" /></button>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          {KINDS.map((k) => (
            <button key={k.kind} onClick={() => setKind(k.kind)}
              className={`rounded-xl px-3 py-2 text-xs font-semibold ${kind === k.kind ? 'bg-blue-600 text-white' : 'border border-gray-300 dark:border-gray-600'}`}>{k.label}</button>
          ))}
          <div className="flex gap-1" role="group" aria-label="Standort">
            {([['all', 'Alle Standorte', '#64748b'], ['Bregenz', 'Bregenz', BLUE], ['Friedrichshafen', 'Friedrichshafen', GREEN]] as const).map(([v, label, c]) => (
              <button key={v} onClick={() => setLocation(v)} aria-pressed={location === v}
                style={location === v ? { backgroundColor: c, borderColor: c, color: '#fff' } : { borderColor: c, color: c }}
                className="rounded-xl border-2 px-3 py-2 text-xs font-semibold">{label}</button>
            ))}
          </div>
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
        {split && <p className="mb-2 text-xs text-gray-600 dark:text-gray-300">Davon: {split.map(({ l, a: x }, i) => <span key={l}>{i ? ' · ' : ''}<span style={{ color: LOCATION_COLORS[l].strong }} className="font-semibold">{l}</span> <strong>{formatCurrency(x.revenue)}</strong> ({x.bons} Bons)</span>)}</p>}
        <div className="mb-3 rounded-xl border border-gray-200 px-3 py-2 text-xs dark:border-gray-700" data-testid="weather">
          <p className="mb-1 font-bold">{kind === 'day' ? `Wetter am ${a.rangeLabel.split(' · ')[0]}` : `Wetter im Zeitraum (${a.rangeLabel.split(' · ').pop()})`}</p>
          {weather?.key !== weatherKey ? <p className="text-gray-500">Wetter wird geladen …</p> : weather.rows.map(({ l, day, range }) => (
            <div key={l} className="py-0.5">
              <span className="font-semibold" style={{ color: LOCATION_COLORS[l].strong }}>{l}</span>{': '}
              {kind === 'day' ? (day ? <><strong>{day.summary}</strong>{weatherDetails(day) ? ` · ${weatherDetails(day)}` : ''}{day.verlauf ? <span className="block text-gray-500">Verlauf: {day.verlauf}</span> : null}</>
                : <span className="text-gray-500">Wetter nicht verfügbar (kein Internet?). Die Analyse ist davon nicht betroffen.</span>)
                : range ? <>{rangeWeatherText(summarizeRange(range, periodDays))}<span className="block text-gray-500">{range.length} von {periodDays} Tagen mit Wetterdaten (Zeitraum bis heute).</span>
                  {kind === 'week' && <span className="mt-1 flex flex-wrap gap-1">{range.map((d) => <span key={d.date} className="rounded-lg border border-gray-200 px-1.5 py-0.5 dark:border-gray-700">{d.date.slice(8, 10)}.{d.date.slice(5, 7)}.: {d.summary}{d.tMax !== null ? `, ${d.tMax.toLocaleString('de-DE')} °C` : ''}</span>)}</span>}</>
                  : <span className="text-gray-500">Wetter nicht verfügbar (kein Internet?). Die Analyse ist davon nicht betroffen.</span>}
            </div>
          ))}
          <p className="mt-1 text-[10px] text-gray-500">Werte für den Ort, nur zur Einordnung. Quelle: {kind === 'day' ? (weather?.rows.find((r) => r.day)?.day?.source ?? 'Deutscher Wetterdienst (Bright Sky), Ersatz: Open-Meteo') : 'Open-Meteo (Tageswerte)'}.</p>
        </div>
        <p className="mb-3 text-xs text-gray-600 dark:text-gray-300">
          Rechnung: Verkäufe {formatCurrency(a.salesRevenue)} {a.stornoRevenue < 0 ? '−' : '+'} Stornos {formatCurrency(Math.abs(a.stornoRevenue))} = {formatCurrency(a.revenue)}.
          Stornos zählen am Stornotag. Abstand: aufeinanderfolgende Bons je Standort und Tag, Pausen über 30 Minuten zählen nicht. Eine Suche im Journal wird in der Analyse nicht berücksichtigt.
        </p>

        <Section title={chartTitle} open={open.chart} onToggle={() => toggle('chart')}
          right={<div className="flex gap-1" role="group" aria-label="Diagrammart">{CHART_TYPES.map((c) => (
            <button key={c.type} onClick={() => setChartType(c.type)} aria-pressed={chartType === c.type}
              className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${chartType === c.type ? 'bg-blue-600 text-white' : 'border border-gray-300 dark:border-gray-600'}`}>{c.label}</button>))}</div>}>
          <div className="mb-2 rounded-lg bg-gray-100 px-3 py-1.5 text-xs dark:bg-gray-800" data-testid="chart-detail">
            {selItem ? <><strong>{selItem.fullLabel}</strong> · {formatCurrency(selItem.revenue)} · {selItem.bons} Bons
              {split && split.map(({ l, a: x }) => <span key={l} className="ml-2 font-semibold" style={{ color: LOCATION_COLORS[l].strong }}>{l === 'Friedrichshafen' ? 'FN' : 'BG'} {formatCurrency(x.buckets[selItem.i]?.revenue ?? 0)}</span>)}</>
              : <span className="text-gray-500">Tippe auf einen Balken, Punkt oder ein Kreisstück: Dann stehen hier Zeit, Umsatz und Bons.</span>}
          </div>
          {chartType === 'bar' && (
            <>
              <div className="flex h-40 items-end justify-start gap-1" role="img" aria-label={chartTitle}>
                {items.length === 0 && <p className="self-center text-xs text-gray-500">Keine Verkäufe im Zeitraum.</p>}
                {items.map((b) => {
                  const i = b.i;
                  const parts = split ? split.map(({ l, a: x }) => ({ l, v: x.buckets[i]?.revenue ?? 0 })) : null;
                  const mixed = parts && parts.some((p) => p.v < 0);
                  return (
                    <div key={i} onClick={() => setSel(sel === i ? null : i)} className={`flex h-full min-w-0 max-w-[64px] flex-1 cursor-pointer flex-col items-center justify-end ${sel !== null && sel !== i ? 'opacity-40' : ''}`} title={`${b.fullLabel}: ${formatCurrency(b.revenue)} · ${b.bons} Bons${parts ? ' (' + parts.map((p) => `${p.l} ${formatCurrency(p.v)}`).join(', ') + ')' : ''}`}>
                      {parts && !mixed && b.revenue > 0 ? (
                        <div className="flex w-full flex-col justify-end" style={{ height: `${Math.max(1, b.revenue / maxRev * 100)}%` }}>
                          {parts.map((p) => p.v > 0 ? <div key={p.l} style={{ height: `${p.v / b.revenue * 100}%`, backgroundColor: LOCATION_COLORS[p.l].strong }} /> : null)}
                        </div>
                      ) : (
                        <div className={b.revenue < 0 ? 'w-full bg-red-500' : 'w-full'} style={{ height: `${Math.max(1, Math.abs(b.revenue) / maxRev * 100)}%`, opacity: b.revenue === 0 ? 0.15 : 1, backgroundColor: b.revenue < 0 ? undefined : locColor === '#64748b' ? BLUE : locColor }} />
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-1 flex justify-start gap-1 text-[10px] text-gray-500">
                {items.map((b) => <span key={b.i} className="min-w-0 max-w-[64px] flex-1 truncate text-center">{b.label}</span>)}
              </div>
              <p className="mt-0.5 text-center text-[10px] text-gray-400">{axisCaption}</p>
            </>
          )}
          {chartType === 'line' && <LineChart sel={sel} onSel={(i) => setSel(sel === i ? null : i)} items={items} a={a} split={split} locColor={locColor} caption={axisCaption} label={chartTitle} />}
          {chartType === 'pie' && <PieChart items={items} sel={sel} onSel={(i) => setSel(sel === i ? null : i)} />}
          {split && <Legend />}
          {best && best.revenue > 0 && (
            <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
              {kind === 'day' ? 'Stärkste Stunde' : kind === 'year' ? 'Stärkster Monat' : 'Stärkster Tag'}: <strong>{best.fullLabel}</strong> · {formatCurrency(best.revenue)} ({best.bons} Bons)
              {avgPerUnit !== null && <> · Ø je {unitName}{items.length < a.buckets.length ? ' (bis heute)' : ''}: <strong>{formatCurrency(avgPerUnit)}</strong></>}
            </p>
          )}
          <p className={`mt-1 text-xs font-semibold ${a.bucketsMatchTotal ? 'text-green-600' : 'text-red-600'}`}>
            {a.bucketsMatchTotal ? `Kontrolle ok: Summe aller ${unitPlural} = Gesamtumsatz` : `Kontrolle FEHLER: Summe der ${unitPlural} weicht vom Gesamtumsatz ab`}
          </p>
        </Section>

        <Section title={`Tabelle je ${unitName}`} open={open.table} onToggle={() => toggle('table')}>
          <div className="max-h-60 overflow-y-auto pr-4 text-xs">
            <table className="w-full">
              <thead><tr className="text-left text-gray-500">
                <th>{unitName}</th><th className="text-right">Bons</th>
                {split && split.map(({ l }) => <th key={l} className="text-right" style={{ color: LOCATION_COLORS[l].strong }}>{l === 'Friedrichshafen' ? 'FN' : 'BG'}</th>)}
                <th className="text-right">Umsatz</th>
              </tr></thead>
              <tbody>
                {items.length === 0 && <tr><td colSpan={split ? 5 : 3} className="py-1 text-gray-500">Keine Verkäufe im Zeitraum.</td></tr>}
                {items.map((b) => (
                  <tr key={b.i} className={`border-t border-gray-100 dark:border-gray-800 ${b.revenue === 0 && b.bons === 0 ? 'text-gray-400' : ''}`}>
                    <td>{b.fullLabel}</td><td className="text-right">{b.bons}</td>
                    {split && split.map(({ l, a: x }) => <td key={l} className="text-right">{formatCurrency(x.buckets[b.i]?.revenue ?? 0)}</td>)}
                    <td className="text-right">{formatCurrency(b.revenue)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-gray-300 font-bold dark:border-gray-600"><td>Summe</td><td className="text-right">{a.buckets.reduce((s, b) => s + b.bons, 0)}</td>
                  {split && split.map(({ l, a: x }) => <td key={l} className="text-right">{formatCurrency(x.buckets.reduce((s, b) => s + b.revenue, 0))}</td>)}
                  <td className="text-right">{formatCurrency(a.buckets.reduce((s, b) => s + b.revenue, 0))}</td></tr>
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Warengruppen" open={open.groups} onToggle={() => toggle('groups')}>
          {a.groups.length === 0 ? <p className="text-xs text-gray-500">Keine Verkäufe im Zeitraum.</p> : a.groups.map((g) => (
            <div key={g.name} className="flex justify-between border-t border-gray-100 py-1 text-xs dark:border-gray-800"><span>{g.name} ({qty(g.quantity)})</span><strong>{formatCurrency(g.revenue)}</strong></div>
          ))}
        </Section>

        <Section title="Was wurde verkauft (nach Umsatz)" open={open.articles} onToggle={() => toggle('articles')}>
          <div className="max-h-72 overflow-y-auto pr-4">
            {a.articles.length === 0 ? <p className="text-xs text-gray-500">Keine Verkäufe im Zeitraum.</p> : a.articles.map((x) => (
              <div key={x.name} className="border-t border-gray-100 py-1 text-xs dark:border-gray-800">
                <div className="flex justify-between"><span className="truncate">{x.name}</span><span className="shrink-0 pl-2">{qty(x.quantity)} · <strong>{formatCurrency(x.revenue)}</strong></span></div>
                <div className="h-1 rounded bg-gray-100 dark:bg-gray-800"><div className="h-1 rounded" style={{ width: `${Math.max(1, Math.abs(x.revenue) / maxQty * 100)}%`, backgroundColor: locColor === '#64748b' ? BLUE : locColor }} /></div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, open, onToggle, right, children }: { title: string; open: boolean; onToggle: () => void; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-3 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
      <div className="flex items-center justify-between gap-2">
        <button onClick={onToggle} aria-expanded={open} className="flex items-center gap-1 text-sm font-bold">
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`} />{title}
        </button>
        {open && right}
      </div>
      {open && <div className="mt-2">{children}</div>}
    </section>
  );
}

function Legend() {
  return <p className="mt-1 flex gap-3 text-[11px]"><span style={{ color: BLUE }}>■ Bregenz</span><span style={{ color: GREEN }}>■ Friedrichshafen</span></p>;
}

type ChartItem = { i: number; label: string; fullLabel: string; revenue: number; bons: number };

function LineChart({ sel, onSel, items, a, split, locColor, caption, label }: { sel: number | null; onSel: (i: number) => void; items: ChartItem[]; a: ReturnType<typeof computeAnalysis>; split: { l: 'Bregenz' | 'Friedrichshafen'; a: ReturnType<typeof computeAnalysis> }[] | null; locColor: string; caption: string; label: string }) {
  const W = 600, H = 160, n = items.length;
  if (n === 0) return <p className="text-xs text-gray-500">Keine Verkäufe im Zeitraum.</p>;
  const series = [
    ...(split ? split.map(({ l, a: x }) => ({ key: l, color: LOCATION_COLORS[l].strong, vals: items.map((b) => x.buckets[b.i]?.revenue ?? 0), dash: false })) : []),
    { key: 'gesamt', color: split ? '#94a3b8' : locColor, vals: items.map((b) => a.buckets[b.i].revenue), dash: !!split },
  ];
  const all = series.flatMap((s) => s.vals);
  const max = Math.max(0.01, ...all), min = Math.min(0, ...all);
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * (W - 20) + 10);
  const y = (v: number) => H - 10 - ((v - min) / (max - min)) * (H - 20);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label={label}>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeWidth="0.5" />
        {series.map((s) => <polyline key={s.key} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ? '4 3' : undefined} points={s.vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />)}
        {sel !== null && items.some((b) => b.i === sel) && <line x1={x(items.findIndex((b) => b.i === sel))} x2={x(items.findIndex((b) => b.i === sel))} y1="0" y2={H} stroke="#f59e0b" strokeWidth="1.5" />}
        {series.map((s) => s.vals.map((v, i) => <circle key={`${s.key}${i}`} cx={x(i)} cy={y(v)} r="3" fill={s.color}><title>{`${items[i].fullLabel}: ${formatCurrency(v)}`}</title></circle>))}
        {items.map((b, i) => <rect key={`hit${b.i}`} x={x(i) - Math.max(6, (W - 20) / Math.max(1, n - 1) / 2)} y="0" width={Math.max(12, (W - 20) / Math.max(1, n - 1))} height={H} fill="transparent" className="cursor-pointer" onClick={() => onSel(b.i)} />)}
      </svg>
      <div className="mt-1 flex gap-0.5 text-[10px] text-gray-500">{items.map((b) => <span key={b.i} className="min-w-0 flex-1 truncate text-center">{b.label}</span>)}</div>
      <p className="mt-0.5 text-center text-[10px] text-gray-400">{caption}</p>
      {split && <p className="text-[10px] text-gray-400">Gestrichelt: beide Standorte zusammen</p>}
    </>
  );
}

function PieChart({ items, sel, onSel }: { items: ChartItem[]; sel: number | null; onSel: (i: number) => void }) {
  const parts = items.map((b, k) => ({ ...b, color: PIE_COLORS[k % PIE_COLORS.length] })).filter((b) => b.revenue > 0);
  const total = parts.reduce((s, b) => s + b.revenue, 0);
  if (total <= 0) return <p className="text-xs text-gray-500">Keine Umsätze im Zeitraum.</p>;
  let acc = 0;
  const R = 70;
  const slices = parts.map((p) => {
    const a0 = (acc / total) * 2 * Math.PI; acc += p.revenue; const a1 = (acc / total) * 2 * Math.PI;
    const pt = (t: number) => `${80 + R * Math.sin(t)},${80 - R * Math.cos(t)}`;
    const d = parts.length === 1 ? `M80,${80 - R} A${R},${R} 0 1 1 79.99,${80 - R} Z` : `M80,80 L${pt(a0)} A${R},${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1)} Z`;
    return { ...p, d, pct: (p.revenue / total) * 100 };
  });
  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 160 160" className="h-44 w-44" role="img" aria-label="Kreisdiagramm">
        {slices.map((s) => <path key={s.i} d={s.d} fill={s.color} stroke={sel === s.i ? '#f59e0b' : '#fff'} strokeWidth={sel === s.i ? 2.5 : 0.5} opacity={sel !== null && sel !== s.i ? 0.45 : 1} className="cursor-pointer" onClick={() => onSel(s.i)}><title>{`${s.fullLabel}: ${formatCurrency(s.revenue)} (${s.pct.toFixed(1)} %)`}</title></path>)}
      </svg>
      <div className="grid grid-cols-2 gap-x-4 text-[11px]">
        {slices.map((s) => <span key={s.i} onClick={() => onSel(s.i)} className="cursor-pointer"><span style={{ color: s.color }}>■</span> {s.fullLabel}: {s.pct.toFixed(1).replace('.', ',')} %</span>)}
      </div>
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-gray-200 px-3 py-2 dark:border-gray-700"><p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p><p className="text-sm font-bold">{value}</p></div>;
}
