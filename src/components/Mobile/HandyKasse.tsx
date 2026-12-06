import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShotButton } from '@/components/ShotButton';
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, ShoppingCart, Loader2, Minus, Plus, RefreshCw, Search, Star, Trash2, X } from 'lucide-react';
import { callMobile, MobileApiError, newMobileReceiptId } from '@/lib/mobileApi';
import { formatCurrency } from '@/lib/format';
import { SwipeConfirm } from './SwipeConfirm';

/**
 * Handykasse (28.11.2026): kompakter Verkauf auf dem Smartphone, gekoppelt mit derselben Kasse wie der Retoure-Modus.
 * Das Handy schickt nur Artikel, Menge und Schüsse; Preis, Pfand und Steuer berechnet der Server aus dem Katalog.
 * Pfand-Retoure: im Retoure-Modus „In Warenkorb übernehmen“; sie steht dann als eigene Zeile im Warenkorb und wird im selben Bon gebucht.
 * Favoriten (Stern) sind nur auf diesem Handy gespeichert; Listen zeigen zuerst 6 Artikel, der Rest klappt auf.
 */
interface Pairing { token: string; location: string; staff_name: string; session_id: string; pfand_amount: number }
interface CatProduct { id: string; name: string; categoryId: string; hasShot: boolean; free: boolean; price: number; pfand: number; spirit: 'likoer' | 'schnaps' | null }
interface Catalog { location: string; categories: Array<{ id: string; name: string }>; products: CatProduct[]; shots: Array<{ id: string; name: string; price: number }> }
interface Line { productId: string; quantity: number; shots: string[] }
interface Sale { id: string; payment: 'cash' | 'card'; lines: Line[]; retoure: number; total: number; at: number; state: 'ok' | 'pending' | 'queued' | 'error' }

const CATALOG_KEY = 'woodmo_mobile_catalog';
const FAV_KEY = 'woodmo_mobile_favorites';
const FIRST_SHOWN = 6;
const FAVORITES = '__fav__';
function readFavorites(): string[] { try { const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } }
const round2 = (v: number) => Math.round(v * 100) / 100;
const time = (ms: number) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

function readCachedCatalog(location: string): Catalog | null {
  try { const raw = sessionStorage.getItem(CATALOG_KEY); const value = raw ? JSON.parse(raw) as Catalog : null; return value && value.location === location ? value : null; } catch { return null; }
}

interface Props {
  pairing: Pairing;
  ended: boolean;
  online: boolean;
  setOnline: (online: boolean) => void;
  onEnded: (message: string) => void;
  setBusy: (busy: boolean) => void;
  /** Pfand-Retoure im Warenkorb (Stück), vom Retoure-Modus übernommen. */
  retoure: number;
  setRetoure: (count: number | ((current: number) => number)) => void;
  /** Meldet, ob der Warenkorb etwas enthält (steuert den Retoure-Modus). */
  onCartFilled: (filled: boolean) => void;
}

export function HandyKasse({ pairing, ended, online, setOnline, onEnded, setBusy, retoure, setRetoure, onCartFilled }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(() => readCachedCatalog(pairing.location));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<string[]>(readFavorites);
  const [category, setCategory] = useState(() => readFavorites().length > 0 ? FAVORITES : 'all');
  const [favEdit, setFavEdit] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [cartOpen, setCartOpen] = useState(true);
  const [cart, setCart] = useState<Line[]>([]);
  const [payment, setPayment] = useState<'cash' | 'card' | null>(null);
  const [given, setGiven] = useState<number | null>(null); // nur Anzeige für Rückgeld (Schnellauswahl, kein freies Feld)
  const [sales, setSales] = useState<Sale[]>([]);
  const [shotLine, setShotLine] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await callMobile<Catalog & { ok: boolean }>('catalog_get', { token: pairing.token });
      setCatalog(result); setError(null); setOnline(true);
      try { sessionStorage.setItem(CATALOG_KEY, JSON.stringify(result)); } catch { /* privater Modus */ }
    } catch (cause) {
      if (cause instanceof MobileApiError && cause.status === 410) onEnded(cause.message);
      else if (cause instanceof MobileApiError && cause.status === 0) setOnline(false);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setLoading(false); }
  }, [pairing.token, onEnded, setOnline]);

  // Katalog beim Öffnen laden und alle 5 Minuten auffrischen (Preisänderungen am Tablet).
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, 300_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const products = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('de-DE');
    return (catalog?.products ?? []).filter((p) => (needle || category === 'all' || (category === FAVORITES ? favorites.includes(p.id) : p.categoryId === category)) && (!needle || p.name.toLocaleLowerCase('de-DE').includes(needle)));
  }, [catalog, category, search, favorites]);
  const limited = !search.trim() && !favEdit && !expanded && products.length > FIRST_SHOWN;
  const shownProducts = limited ? products.slice(0, FIRST_SHOWN) : products;
  const toggleFavorite = (id: string) => setFavorites((prev) => {
    const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    try { localStorage.setItem(FAV_KEY, JSON.stringify(next)); } catch { /* privater Modus */ }
    return next;
  });
  const byId = useMemo(() => new Map((catalog?.products ?? []).map((p) => [p.id, p])), [catalog]);
  const shotById = useMemo(() => new Map((catalog?.shots ?? []).map((s) => [s.id, s])), [catalog]);

  const unit = useCallback((line: Line) => {
    const product = byId.get(line.productId);
    if (!product) return { price: 0, pfand: 0 };
    return { price: round2(product.price + line.shots.reduce((sum, id) => sum + (shotById.get(id)?.price ?? 0), 0)), pfand: product.pfand };
  }, [byId, shotById]);
  const total = round2(cart.reduce((sum, line) => { const u = unit(line); return sum + (u.price + u.pfand) * line.quantity; }, 0));
  const pfandTotal = round2(cart.reduce((sum, line) => sum + unit(line).pfand * line.quantity, 0));
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  // Pfand-Retoure im Bon: Bar = verrechnet; Karte = Becher zuerst mit Ware + Pfand verrechnet (Karte nie unter 0 €), Rest bar ausgezahlt (wie am Tablet, 6.12.).
  const unitPfand = pairing.pfand_amount;
  const retoureAmount = round2(retoure * unitPfand);
  const coveredCups = unitPfand > 0 ? Math.min(retoure, Math.floor(Math.round(total * 100) / Math.round(unitPfand * 100))) : 0;
  const cashPayout = round2((retoure - coveredCups) * unitPfand);
  const hasGoods = cart.length > 0;
  const filled = hasGoods || retoure > 0;
  const payAmount = payment === 'card' && hasGoods ? round2(total - coveredCups * unitPfand) : round2(total - retoureAmount);
  // 6.12.: Karte nur bei Bon über 0 € (Ware + Pfand − Retoure); bei 0 € oder Minus bar buchen.
  const cardBlocked = hasGoods && retoure > 0 && round2(total - retoureAmount) <= 0.004;
  const effectivePayment: 'cash' | 'card' | null = hasGoods ? (cardBlocked && payment === 'card' ? null : payment) : 'cash';
  useEffect(() => { onCartFilled(filled); }, [filled, onCartFilled]);

  function flash(text: string) { setNotice(text); window.setTimeout(() => setNotice((current) => current === text ? null : current), 1800); }

  function add(product: CatProduct) {
    if (product.free) { flash('Freier Preis: nur am Tablet'); return; }
    setCart((prev) => {
      const index = prev.findIndex((l) => l.productId === product.id && l.shots.length === 0);
      return index >= 0 ? prev.map((l, i) => i === index ? { ...l, quantity: Math.min(99, l.quantity + 1) } : l) : [...prev, { productId: product.id, quantity: 1, shots: [] }];
    });
  }
  const change = (index: number, delta: number) => setCart((prev) => prev.map((l, i) => i === index ? { ...l, quantity: l.quantity + delta } : l).filter((l) => l.quantity > 0));
  const remove = (index: number) => setCart((prev) => prev.filter((_, i) => i !== index));
  /** Wie am Tablet: ein Schuss gilt für ein Getränk; bei Menge > 1 wird eines abgetrennt. */
  function addShot(index: number, shotId: string) {
    setCart((prev) => prev.flatMap((line, i) => {
      if (i !== index) return [line];
      const updated: Line = { productId: line.productId, quantity: 1, shots: [...line.shots, shotId] };
      return line.quantity > 1 ? [{ ...line, quantity: line.quantity - 1 }, updated] : [updated];
    }));
    setShotLine((current) => current !== null && cart[current] && cart[current].quantity > 1 ? current + 1 : current);
  }
  const clearShots = (index: number) => setCart((prev) => prev.map((l, i) => i === index ? { ...l, shots: [] } : l));

  async function send(entry: Sale) {
    try {
      const result = await callMobile<{ total: number }>('sale_book', { token: pairing.token, id: entry.id, payment: entry.payment, lines: entry.lines, retoure: entry.retoure });
      setSales((list) => list.map((s) => s.id === entry.id ? { ...s, state: 'ok', total: result.total } : s));
      setOnline(true);
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (cause instanceof MobileApiError && cause.status === 0) {
        setOnline(false);
        setSales((list) => list.map((s) => s.id === entry.id ? { ...s, state: 'queued' } : s));
        return true; // gemerkt, wird automatisch nachgesendet
      }
      if (cause instanceof MobileApiError && cause.status === 410) onEnded(message);
      setSales((list) => list.map((s) => s.id === entry.id ? { ...s, state: 'error' } : s));
      setError(`${message} Bon NICHT gebucht.`);
      return false;
    }
  }

  async function book() {
    if (sending || ended || !filled || !effectivePayment) return;
    setSending(true); setError(null); setBusy(true);
    const entry: Sale = { id: newMobileReceiptId(), payment: effectivePayment, lines: cart, retoure, total: round2(total - retoureAmount), at: Date.now(), state: 'pending' };
    setSales((list) => [entry, ...list].slice(0, 20));
    const ok = await send(entry);
    if (ok) { setCart([]); setPayment(null); setGiven(null); setRetoure(0); }
    setSending(false); setBusy(false);
  }

  // Wartende Bons automatisch nachsenden (älteste zuerst), sobald das Netz zurück ist. Gleiche Bon-ID: nie doppelt.
  const salesRef = useRef<Sale[]>([]);
  salesRef.current = sales;
  const flushing = useRef(false);
  useEffect(() => {
    const flush = async () => {
      if (flushing.current || ended || !navigator.onLine) return;
      const waiting = [...salesRef.current].filter((s) => s.state === 'queued').reverse();
      if (waiting.length === 0) return;
      flushing.current = true;
      try { for (const entry of waiting) { const ok = await send(entry); if (!ok || !navigator.onLine) break; } }
      finally { flushing.current = false; }
    };
    const timer = window.setInterval(() => { void flush(); }, 6_000);
    window.addEventListener('online', flush);
    return () => { window.clearInterval(timer); window.removeEventListener('online', flush); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- send/ended werden über Referenzen und frische Renderer erfasst
  }, [pairing.token, ended]);

  const stateLabel = (s: Sale) => s.state === 'ok' ? '✓ gebucht' : s.state === 'error' ? '✗ nicht gebucht' : s.state === 'queued' ? '⏳ wartet auf Netz' : '… sendet';
  const shotTarget = shotLine !== null ? cart[shotLine] : undefined;
  const shotTargetProduct = shotTarget ? byId.get(shotTarget.productId) : undefined;

  if (!catalog) {
    return (
      <div className="gx-panel rounded-3xl p-5 text-center">
        {loading ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : <p className="text-sm font-semibold">Artikel werden geladen …</p>}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-[color:var(--gx-err)]">{error}</p>}
        {error && <button type="button" onClick={() => void load()} className="gx-btn mt-3 min-h-12 w-full rounded-xl font-bold">Erneut versuchen</button>}
      </div>
    );
  }

  return (
    <div className="pb-6">
      <div className="flex items-center gap-2">
        <label className="gx-panel flex min-h-10 flex-1 items-center gap-2 rounded-xl px-2.5">
          <Search className="h-4 w-4 shrink-0" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Artikel suchen" aria-label="Artikel suchen" className="min-w-0 flex-1 bg-transparent text-sm" />
          {search && <button type="button" aria-label="Suche leeren" onClick={() => setSearch('')}><X className="h-4 w-4" /></button>}
        </label>
        <button type="button" aria-label={cartOpen ? 'Warenkorb schließen' : 'Warenkorb öffnen'} aria-expanded={cartOpen} onClick={() => setCartOpen((v) => !v)}
          className={`gx-btn flex h-10 shrink-0 items-center justify-center gap-0.5 rounded-xl px-2 ${cartOpen ? 'gx-btn-danger' : 'gx-btn-ok'}`}>
          {cartOpen ? <><ShoppingCart className="h-4 w-4" /><ArrowRight className="h-4 w-4" /></> : <><ArrowLeft className="h-4 w-4" /><ShoppingCart className="h-4 w-4" />{filled && <span className="ml-0.5 text-xs font-black">{count + (retoure > 0 ? 1 : 0)}</span>}</>}
        </button>
        <button type="button" aria-label="Favoriten wählen" aria-pressed={favEdit} onClick={() => { setFavEdit((v) => !v); if (!favEdit) setCategory('all'); }} className={`gx-btn flex h-10 w-10 items-center justify-center rounded-xl ${favEdit ? 'gx-btn-pri' : ''}`}><Star className="h-4 w-4" /></button>
        <button type="button" aria-label="Artikel neu laden" onClick={() => void load()} className="gx-btn flex h-10 w-10 items-center justify-center rounded-xl"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
      </div>
      <div className="-mx-1 mt-1.5 flex gap-1 overflow-x-auto px-1 pb-1">
        {[...(favorites.length > 0 && !favEdit ? [{ id: FAVORITES, name: '★ Favoriten' }] : []), { id: 'all', name: 'Alle' }, ...catalog.categories].map((c) => (
          <button key={c.id} type="button" onClick={() => { setCategory(c.id); setExpanded(false); }}
            className={`gx-btn min-h-8 shrink-0 rounded-full px-2.5 text-xs font-bold ${category === c.id ? 'gx-btn-pri' : ''}`}>{c.name}</button>
        ))}
      </div>
      {favEdit && <p className="gx-muted mt-1 text-center text-xs font-semibold">Favoriten wählen: Artikel antippen (★), danach oben den Stern wieder tippen.</p>}
      <div className="mt-1.5 grid grid-cols-3 gap-1">
        {shownProducts.map((p) => (
          <button key={p.id} type="button" onClick={() => favEdit ? toggleFavorite(p.id) : add(p)} disabled={ended}
            className={`gx-btn relative flex min-h-[3.25rem] flex-col items-center justify-center rounded-lg px-1 py-1 text-center ${favEdit && favorites.includes(p.id) ? 'gx-btn-pri' : ''}`}>
            {favorites.includes(p.id) && <Star className="absolute right-1 top-1 h-3 w-3 fill-current" />}
            <span className="line-clamp-2 text-xs font-extrabold leading-tight">{p.name}</span>
            <span className="gx-muted text-[11px] font-bold">{p.free ? 'frei' : formatCurrency(p.price)}{p.pfand > 0 ? ' +P' : ''}</span>
          </button>
        ))}
        {products.length === 0 && <p className="gx-muted col-span-3 py-3 text-center text-sm">{category === FAVORITES ? 'Noch keine Favoriten.' : 'Kein Artikel gefunden.'}</p>}
      </div>
      {!search.trim() && !favEdit && products.length > FIRST_SHOWN && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="gx-btn mt-1 flex min-h-8 w-full items-center justify-center gap-1 rounded-lg text-xs font-bold">
          {expanded ? <><ChevronUp className="h-4 w-4" /> Weniger anzeigen</> : <><ChevronDown className="h-4 w-4" /> Alle {products.length} anzeigen</>}
        </button>
      )}

      <div hidden={!cartOpen}>
      <div className="gx-panel mt-2 rounded-2xl p-2.5">
        <div className="flex items-center justify-between">
          <p className="gx-heading text-xs font-bold uppercase tracking-[.12em]">Warenkorb ({count}{retoure > 0 ? ` + ${retoure} Retoure` : ''})</p>
          {filled && <button type="button" onClick={() => { setCart([]); setPayment(null); setRetoure(0); }} className="gx-muted text-xs font-bold underline">Leeren</button>}
        </div>
        {!filled && <p className="gx-muted py-2 text-center text-sm">Artikel antippen.</p>}
        <ul className="mt-1 divide-y divide-[color:var(--gx-line)]">
          {cart.map((line, index) => {
            const product = byId.get(line.productId);
            const u = unit(line);
            return (
              <li key={`${line.productId}-${line.shots.join('+')}-${index}`} className="py-1.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{product?.name ?? 'Artikel'}</p>
                    {line.shots.length > 0 && <p className="gx-muted truncate text-xs">+ {line.shots.map((id) => shotById.get(id)?.name ?? '?').join(', ')}</p>}
                  </div>
                  <button type="button" aria-label="Weniger" onClick={() => change(index, -1)} className="gx-btn flex h-9 w-9 items-center justify-center rounded-lg"><Minus className="h-4 w-4" /></button>
                  <span className="w-6 text-center text-base font-extrabold">{line.quantity}</span>
                  <button type="button" aria-label="Mehr" onClick={() => change(index, 1)} disabled={line.quantity >= 99} className="gx-btn flex h-9 w-9 items-center justify-center rounded-lg"><Plus className="h-4 w-4" /></button>
                  <span className="w-16 text-right text-sm font-extrabold">{formatCurrency(u.price * line.quantity)}</span>
                  <button type="button" aria-label="Position löschen" onClick={() => remove(index)} className="flex h-9 w-9 items-center justify-center rounded-lg text-[color:var(--gx-err)]"><Trash2 className="h-4 w-4" /></button>
                </div>
                {product?.hasShot && (
                  <div className="mt-1"><ShotButton onClick={() => setShotLine(index)} label="Schuss wählen" /></div>
                )}
              </li>
            );
          })}
          {retoure > 0 && (
            <li className="py-1.5">
              <div className="flex items-center gap-1.5">
                <p className="min-w-0 flex-1 truncate text-sm font-bold">Pfand-Retoure</p>
                <button type="button" aria-label="Retoure weniger" onClick={() => setRetoure((c) => Math.max(0, c - 1))} className="gx-btn flex h-8 w-8 items-center justify-center rounded-lg"><Minus className="h-4 w-4" /></button>
                <span className="w-6 text-center text-base font-extrabold">{retoure}</span>
                <button type="button" aria-label="Retoure mehr" onClick={() => setRetoure((c) => Math.min(999, c + 1))} className="gx-btn flex h-8 w-8 items-center justify-center rounded-lg"><Plus className="h-4 w-4" /></button>
                <span className="w-16 text-right text-sm font-extrabold text-[color:var(--gx-ok)]">−{formatCurrency(retoureAmount)}</span>
                <button type="button" aria-label="Retoure entfernen" onClick={() => setRetoure(0)} className="flex h-8 w-8 items-center justify-center rounded-lg text-[color:var(--gx-err)]"><Trash2 className="h-4 w-4" /></button>
              </div>
            </li>
          )}
        </ul>
        {pfandTotal > 0 && <p className="gx-muted mt-1 flex justify-between text-xs font-semibold"><span>darin Pfand</span><span>{formatCurrency(pfandTotal)}</span></p>}
        <p className="mt-1.5 flex items-baseline justify-between"><span className="text-sm font-bold">{hasGoods ? (payment === 'card' && retoure > 0 ? 'Karte' : 'Gesamt') : retoure > 0 ? 'Auszahlen' : 'Gesamt'}</span><span className="text-2xl font-black">{formatCurrency(hasGoods ? payAmount : retoureAmount)}</span></p>
        {hasGoods && retoure > 0 && payment === 'card' && cashPayout > 0 && <p className="mt-0.5 flex justify-between text-sm font-extrabold text-[color:var(--gx-ok)]"><span>Bar auszahlen</span><span>{formatCurrency(cashPayout)}</span></p>}
        {hasGoods && retoure > 0 && payment === 'cash' && payAmount < 0 && <p className="mt-0.5 text-sm font-extrabold text-[color:var(--gx-ok)]">Bar auszahlen: {formatCurrency(-payAmount)}</p>}
        {hasGoods && (
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {(['cash', 'card'] as const).map((method) => (
              <button key={method} type="button" onClick={() => { setPayment(method); setGiven(null); }} disabled={ended || (method === 'card' && cardBlocked)}
                className={`gx-btn min-h-10 rounded-xl text-base font-extrabold ${payment === method ? 'gx-btn-ok' : ''}`}>{method === 'cash' ? 'Bar' : 'Karte'}</button>
            ))}
          </div>
        )}
        {cardBlocked && <p className="gx-muted mt-1 text-xs font-bold">Bei 0 € oder Minusbetrag keine Kartenzahlung: bitte Bar.</p>}
        {hasGoods && payment === 'cash' && payAmount > 0 && (
          <div className="mt-1.5" role="group" aria-label="Gegeben">
            <p className="gx-muted text-xs font-bold">Gegeben</p>
            <div className="mt-1 grid grid-cols-5 gap-1.5">
              {[5, 10, 20, 50, 100].map((note) => (
                <button key={note} type="button" onClick={() => setGiven((g) => g === note ? null : note)}
                  className={`gx-btn min-h-9 rounded-lg text-sm font-extrabold ${given === note ? 'gx-btn-ok' : ''}`}>{note} €</button>
              ))}
            </div>
            {given !== null && (given >= payAmount
              ? <p className="mt-1 flex justify-between text-sm font-extrabold text-[color:var(--gx-ok)]"><span>Rückgeld</span><span>{formatCurrency(round2(given - payAmount))}</span></p>
              : <p className="mt-1 flex justify-between text-sm font-extrabold text-[color:var(--gx-warn)]"><span>Noch offen</span><span>{formatCurrency(round2(payAmount - given))}</span></p>)}
          </div>
        )}
        <div className="mt-1.5">
          <SwipeConfirm compact label={!filled ? 'Erst Artikel wählen' : !effectivePayment ? 'Erst Bar oder Karte wählen' : '← Zum Buchen nach links schieben'}
            disabled={!filled || !effectivePayment || ended} busy={sending} onConfirm={() => void book()} />
        </div>
        {error && <p role="alert" className="mt-2 rounded-xl border border-[color:var(--gx-err)] px-3 py-2 text-sm font-semibold text-[color:var(--gx-err)]">{error}</p>}
      </div>
      </div>

      {sales.length > 0 && (
        <div className="gx-panel mt-3 rounded-2xl p-3">
          <p className="gx-heading mb-2 text-xs font-bold uppercase tracking-[.12em]">Von diesem Handy</p>
          <ul className="space-y-1.5">
            {sales.slice(0, 3).map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm">
                <span className="gx-muted w-12 font-mono">{time(s.at)}</span>
                <span className="font-bold">{s.payment === 'cash' ? 'Bar' : 'Karte'}</span>
                <span className="ml-auto font-bold">{formatCurrency(s.total)}</span>
                <span className={`w-28 text-right text-xs font-bold ${s.state === 'ok' ? 'text-[color:var(--gx-ok)]' : s.state === 'error' ? 'text-[color:var(--gx-err)]' : s.state === 'queued' ? 'text-[color:var(--gx-warn)]' : 'gx-muted'}`}>{stateLabel(s)}</span>
                {s.state === 'error' && !ended && <button type="button" onClick={() => { setError(null); setSales((l) => l.map((x) => x.id === s.id ? { ...x, state: 'pending' } : x)); void send(s); }} className="gx-btn rounded-lg px-2 py-1 text-xs font-bold">Erneut</button>}
              </li>
            ))}
          </ul>
          {sales.length > 3 && (
            <details className="mt-1.5"><summary className="gx-muted cursor-pointer text-xs font-bold">Weitere {sales.length - 3} anzeigen</summary>
              <ul className="mt-1.5 space-y-1.5">{sales.slice(3).map((s) => <li key={s.id} className="flex items-center gap-2 text-sm"><span className="gx-muted w-12 font-mono">{time(s.at)}</span><span className="font-bold">{s.payment === 'cash' ? 'Bar' : 'Karte'}</span><span className="ml-auto font-bold">{formatCurrency(s.total)}</span><span className="w-28 text-right text-xs font-bold">{stateLabel(s)}</span></li>)}</ul>
            </details>
          )}
        </div>
      )}

      {!online && <p className="mt-3 text-center text-xs font-semibold text-[color:var(--gx-warn)]">Ohne Netz: Bons werden gemerkt und automatisch gesendet.</p>}
      {notice && <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-40 mx-auto w-fit rounded-full bg-black/80 px-4 py-2 text-sm font-bold text-white">{notice}</div>}

      {shotTarget && shotTargetProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3" role="dialog" aria-modal="true" onClick={() => setShotLine(null)}>
          <div className="gx-panel max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-3xl p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-lg font-extrabold">Schuss zu {shotTargetProduct.name}</p>
              <button type="button" aria-label="Schließen" onClick={() => setShotLine(null)} className="flex h-10 w-10 items-center justify-center"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {catalog.shots.map((shot) => (
                <button key={shot.id} type="button" onClick={() => { if (shotLine !== null) addShot(shotLine, shot.id); }} className="gx-btn flex min-h-12 items-center justify-between rounded-xl px-4 text-left">
                  <span className="font-bold">{shot.name}{shotTarget.shots.filter((id) => id === shot.id).length > 0 ? ` · ${shotTarget.shots.filter((id) => id === shot.id).length}×` : ''}</span>
                  <span className="gx-muted text-sm font-bold">{shot.price > 0 ? `+ ${formatCurrency(shot.price)}` : 'kein Aufpreis'}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={shotTarget.shots.length === 0} onClick={() => { if (shotLine !== null) clearShots(shotLine); }} className="gx-btn min-h-12 rounded-xl font-bold disabled:opacity-40">Schüsse entfernen</button>
              <button type="button" onClick={() => setShotLine(null)} className="gx-btn gx-btn-ok min-h-12 rounded-xl font-bold">Fertig</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
