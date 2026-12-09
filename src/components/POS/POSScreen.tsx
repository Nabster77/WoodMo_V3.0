import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { soldAt } from '@/lib/productLocation';
import type { CartItem, Category, CashSession, Product, Transaction, ShotOption, Location, PfandSettings, StaffSecurityQuestion, StaffUser } from '@/types';
import { ProductTile } from './ProductTile';
import { CartItemRow } from './CartItemRow';
import { CartSummary } from './CartSummary';
import { CheckoutModal, type CheckoutSaveResult } from './CheckoutModal';
import { CashOpeningDialog } from './CashOpeningDialog';
import { CashEntryDialog } from './CashEntryDialog';
import { CashCorrectionDialog } from './CashCorrectionDialog';
import { DailyCloseDialog } from './DailyCloseDialog';
import { ShotSelectionDialog } from './ShotSelectionDialog';
import { applyShotChoice, REMOVE_ALL_SHOTS_ID, shotParts } from '@/lib/shotCombine';
import { PfandRetoureDialog } from './PfandRetoureDialog';
import { BonlisteDialog } from './BonlisteDialog';
import type { StornoRecord } from '@/lib/stornoRules';
import type { StornoCloudState } from '@/hooks/useStornoLedger';
import { DynamicIcon } from '@/components/DynamicIcon';
import { sessionTransactions } from '@/lib/sessionTransactions';
import { SHOT_CATEGORY_ID } from '@/lib/shotCatalog';
import { loadJSON, saveJSON } from '@/lib/storage';
import { loadStaffTileLayout, saveStaffTileLayout } from '@/lib/staffTileLayout';
import { formatCurrency } from '@/lib/format';
import {
  ShoppingCart, Trash2, Search, Lock, Move, Euro, Recycle, ClipboardList, Image as ImageIcon, ImageOff, PanelRightClose, PanelRightOpen, ChevronLeft, ChevronRight, Pin, PinOff, Star,
} from 'lucide-react';

// Ansicht der Artikel-Kacheln (Standard: ohne Bilder), nur auf diesem Gerät gespeichert (keine Cloud,
// kein Backup, kein Einfluss auf Buchungen oder Zurücksetzen).
const TILE_IMAGES_KEY = 'pos_tile_images';
/** Bilder an/aus je Warengruppe (und ★-Ansicht), pro Gerät. Ohne Eintrag gilt die bisherige Grundeinstellung. */
/** Virtuelle Warengruppe „Favoriten“: nur von Hand markierte Artikel (nur Anzeige, nicht in der Datenbank). */
const FAVORITES_ID = '__favoriten__';
/** Von Hand markierte Favoriten, pro Gerät gespeichert (nicht in der Datenbank). */
/** Bilder an/aus je Warengruppe (und ★-Ansicht), pro Gerät. */
const TILE_IMAGES_BY_GROUP_KEY = 'pos_tile_images_by_group_v1';
const CART_COLLAPSED_KEY = 'pos_cart_collapsed';
const CART_WIDTH_KEY = 'pos_cart_width';
const CART_PINNED_KEY = 'pos_cart_pinned';

type HeaderAction = 'deposit' | 'withdrawal' | 'pfand' | 'correction' | 'close' | null;

interface Props {
  shotOptions: ShotOption[];
  categories: Category[];
  products: Product[];
  activeSession: CashSession | null;
  /** One checkout = 1 receipt, or 2 when a card payment pays out Pfand-Retoure in cash. Saved atomically. */
  onCheckout: (transactions: Transaction[]) => Promise<'queued-online' | 'queued-offline' | 'test'>;
  onOpenCash: (location: Location, openingBalance: number) => Promise<boolean>;
  onCorrectOpening: (newAmount: number, reason: string) => void;
  onCashEntry: (type: 'deposit' | 'withdrawal', amount: number, reason: string, isPfandRetoure?: boolean) => void;
  onCloseCash: (closingBalance: number, closingWithdrawalAmount: number, countDifferenceReason?: string) => Promise<{ ok: boolean; error?: string; receiptLabel?: string; synced?: boolean }>;
  transactions: Transaction[];
  stornos: StornoRecord[];
  stornoStatus: StornoCloudState;
  stornoError?: string;
  stornoServiceReady: boolean;
  testMode: boolean;
  onCommitStorno: (receipt: Transaction, reason: string, password: string, id: string) => Promise<StornoRecord>;
  onMoveProduct?: (sourceId: string, targetId: string) => void;
  headerAction?: HeaderAction;
  onHeaderActionConsumed?: () => void;
  loginRequest: number;
  selectedLocation?: Location;
  pfandSettings: PfandSettings;
  staffUsers: StaffUser[];
  currentStaff: StaffUser | null;
  online: boolean;
  onStaffAuthenticated: (staff: StaffUser) => void;
  onSetInitialCredentials: (id: string, password: string, question: StaffSecurityQuestion | null, answer: string) => Promise<StaffUser>;
  onConfigureStaffSecurity: (id: string, question: StaffSecurityQuestion | null, answer: string) => Promise<StaffUser>;
  onResetStaffPassword: (id: string, answer: string, password: string) => Promise<StaffUser>;
  lastStaffId: string | null;
  onDiscardEmptySession: () => Promise<void>;
  onHome?: () => void;
  /** 29.11.: Nach bestätigtem Tagesabschluss (Hinweis „OK“ oder nach 6 s): Mitarbeiter wird abgemeldet, danach kann ein wartendes Update starten. */
  onAfterClose?: () => void;
  openingBalanceSuggestions?: Record<Location, number | null>;
  openingBalanceDates?: Record<Location, number | null>;
  /** Offene Kasse je Standort; im Eröffnungsfenster „weiterführen“ für den gewählten Standort. */
  openSessionsByLocation?: Record<Location, CashSession | null>;
  /** Gerät auf den Standort einer dort offenen Kasse umstellen (weiterführen statt neu eröffnen). */
  onContinueSessionAt?: (location: Location) => void;
  /** Meldet die Anzahl Artikel im Warenkorb (Update-Zentrale prüft „Warenkorb ist leer“). */
}

const PFAND_RETOURE_PRODUCT: Product = {
  id: '__pfand_retoure__',
  name: 'Pfand-Retoure',
  categoryId: '__pfand__',
  imageUrl: '',
  taxClass: 'zero',
  available: true,
  sortOrder: 999999,
  hasShot: false,
  prices: { Friedrichshafen: 0, Bregenz: 0 },
  pfand: { Friedrichshafen: 0, Bregenz: 0 },
};

export function POSScreen({
  categories, products, shotOptions, activeSession, onCheckout,
  onOpenCash, onCorrectOpening, onCashEntry, onCloseCash, transactions, stornos, stornoStatus, stornoError, stornoServiceReady, testMode, onCommitStorno, onMoveProduct,
  headerAction, onHeaderActionConsumed, loginRequest, selectedLocation, pfandSettings, staffUsers, currentStaff, online, onStaffAuthenticated, onSetInitialCredentials, onConfigureStaffSecurity, onResetStaffPassword, lastStaffId, onDiscardEmptySession, onHome, onAfterClose, openingBalanceSuggestions, openingBalanceDates, openSessionsByLocation, onContinueSessionAt,
}: Props) {
  const [activeCat, setActiveCat] = useState<string>(categories[0]?.id ?? '');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState('');
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutCommitted, setCheckoutCommitted] = useState(false);
  // Short, non-blocking hint after an offline or test booking (no click needed).
  // Success shows ~2 s and then fades out; offline/test hints stay a bit longer.
  // pointer-events-none: the hint never blocks the next tap.
  const [checkoutNotice, setCheckoutNotice] = useState<{ id: number; tone: 'success' | 'warn'; title: string; detail?: string } | null>(null);
  const [checkoutNoticeFading, setCheckoutNoticeFading] = useState(false);
  useEffect(() => {
    if (!checkoutNotice) return;
    setCheckoutNoticeFading(false);
    // Erfolg: kleine Meldung, nach ca. 2 s weg (Wunsch 22.11.2026). Offline-Hinweis länger.
    const visibleMs = checkoutNotice.tone === 'success' ? 2000 : 4500;
    const fade = window.setTimeout(() => setCheckoutNoticeFading(true), visibleMs);
    const hide = window.setTimeout(() => setCheckoutNotice(null), visibleMs + 700);
    return () => { window.clearTimeout(fade); window.clearTimeout(hide); };
  }, [checkoutNotice]);
  // Der Dialog wird beim ersten Laden passend zum Sitzungsstatus geöffnet.
  // Danach darf nur ein tatsächlich bestätigter Tagesabschluss ihn erneut öffnen.
  // Kurzzeitige Leerstände während Import oder Cloud-Abgleich sind kein Abschluss.
  const [showOpenDialog, setShowOpenDialog] = useState(() => !activeSession || !currentStaff);
  // One shared header control handles both logout and return login. Logging
  // out must not spawn another login button or automatically reopen the modal.
  const previousLoginRequest = useRef(loginRequest);
  useEffect(() => {
    if (loginRequest === previousLoginRequest.current) return;
    previousLoginRequest.current = loginRequest;
    if (!activeSession || !currentStaff) setShowOpenDialog(true);
  }, [loginRequest, activeSession, currentStaff]);
  const openDialogAfterConfirmedClose = useRef(false);
  const afterCloseRef = useRef(onAfterClose);
  afterCloseRef.current = onAfterClose;
  const [showCorrection, setShowCorrection] = useState(false);
  const [cashEntryType, setCashEntryType] = useState<'deposit' | 'withdrawal' | null>(null);
  const [showCloseDialog, setShowCloseDialog] = useState(false);
  const [shotProduct, setShotProduct] = useState<Product | null>(null);
  const [closeNotice, setCloseNotice] = useState<{ receipt?: string; synced: boolean; withdrawal: number } | null>(null);
  const finishCloseNotice = useCallback(() => { setCloseNotice(null); afterCloseRef.current?.(); }, []);
  useEffect(() => {
    if (!closeNotice) return;
    const timer = window.setTimeout(finishCloseNotice, 6000);
    return () => window.clearTimeout(timer);
  }, [closeNotice, finishCloseNotice]);
  const [shotCartIndex, setShotCartIndex] = useState<number | null>(null);
  const [showPfandRetoure, setShowPfandRetoure] = useState(false);
  const [showBonliste, setShowBonliste] = useState(false);
  const [priceEntryProduct, setPriceEntryProduct] = useState<Product | null>(null);
  const [dragMode, setDragMode] = useState(false);
  // Persönliches Layout je Mitarbeiter: beim Wechsel des angemeldeten Mitarbeiters automatisch neu laden.
  const layoutStaffId = currentStaff?.id ?? null;
  const [layoutOwner, setLayoutOwner] = useState<string | null>(layoutStaffId);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadStaffTileLayout(layoutStaffId).favorites);
  const saveFavorites = (next: string[]) => saveStaffTileLayout(layoutStaffId, { favorites: next });
  useEffect(() => {
    const availableIds = new Set(products.map(product => product.id));
    setFavoriteIds(ids => {
      const retained = ids.filter(id => availableIds.has(id));
      if (retained.length === ids.length) return ids;
      saveFavorites(retained);
      return retained;
    });
  }, [products]);
  const [favoriteEdit, setFavoriteEdit] = useState(false);
  // Favoriten direkt in der ★-Ansicht abwählen: Während „Favoriten wählen“ bleiben die
  // Artikel sichtbar (☆ = wird entfernt, nochmal antippen = bleibt). Erst bei „✓ Fertig“
  // verschwinden die abgewählten. Kein Umweg über die Warengruppen nötig.
  const [favoriteEditShown, setFavoriteEditShown] = useState<string[] | null>(null);
  // Letzte echte Warengruppe: ★ ein zweites Mal antippen führt dorthin zurück (★ wirkt wie ein Schalter).
  const lastCategoryRef = useRef<string>(categories[0]?.id ?? '');
  const toggleFavorite = (product: Product) => setFavoriteIds((ids) => {
    const next = ids.includes(product.id) ? ids.filter((id) => id !== product.id) : [...ids, product.id];
    saveFavorites(next);
    return next;
  });
  const [sortMode, setSortMode] = useState<'manual' | 'asc' | 'desc'>('manual');
  const [defaultShowImages] = useState<boolean>(() => loadJSON<boolean>(TILE_IMAGES_KEY, false) === true);
  const [imagesByGroup, setImagesByGroup] = useState<Record<string, boolean>>(() => {
    const stored = loadJSON<unknown>(TILE_IMAGES_BY_GROUP_KEY, {});
    return stored && typeof stored === 'object' && !Array.isArray(stored)
      ? Object.fromEntries(Object.entries(stored as Record<string, unknown>).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>
      : {};
  });
  if (layoutOwner !== layoutStaffId) {
    // Anderer Mitarbeiter angemeldet (oder abgemeldet): dessen gespeicherte Favoriten laden.
    setLayoutOwner(layoutStaffId);
    setFavoriteIds(loadStaffTileLayout(layoutStaffId).favorites);
  }
  // Warenkorb zuklappen: mehr Platz für Kacheln; Buchen, Pfand-Retoure und Bezahlen bleiben gleich.
  const [cartCollapsed, setCartCollapsed] = useState<boolean>(() => loadJSON<boolean>(CART_COLLAPSED_KEY, false) === true);
  const toggleCart = () => setCartCollapsed((value) => { const next = !value; saveJSON(CART_COLLAPSED_KEY, next); return next; });
  // Warenkorb-Breite per Griff am linken Rand ziehen; „Fixieren“ sperrt die Breite. Pro Gerät gespeichert.
  const [cartWidth, setCartWidth] = useState<number | null>(() => {
    const value = loadJSON<number | null>(CART_WIDTH_KEY, null);
    return typeof value === 'number' && value >= 200 && value <= 1600 ? value : null;
  });
  const [cartPinned, setCartPinned] = useState<boolean>(() => loadJSON<boolean>(CART_PINNED_KEY, false) === true);
  const togglePinned = () => setCartPinned((value) => { const next = !value; saveJSON(CART_PINNED_KEY, next); return next; });
  const cartPanelRef = useRef<HTMLDivElement | null>(null);
  const cartDrag = useRef<{ startX: number; startWidth: number; moved: boolean } | null>(null);
  // Griff blendet sich nach 5 Sekunden aus (deckt sonst Artikelnamen ab). Ein Antippen
  // des schmalen Streifens am Warenkorbrand holt ihn wieder für 5 Sekunden.
  const HANDLE_VISIBLE_MS = 5000;
  // Mindestbreite, bei der Name, SCHUSS, Menge und Betrag noch in eine Zeile passen.
  const CART_MIN_ROW_WIDTH = 360;
  const [handleVisible, setHandleVisible] = useState(true);
  const handleTimer = useRef<number | null>(null);
  const showHandle = useCallback(() => {
    setHandleVisible(true);
    if (handleTimer.current) window.clearTimeout(handleTimer.current);
    handleTimer.current = window.setTimeout(() => { if (!cartDrag.current) setHandleVisible(false); }, HANDLE_VISIBLE_MS);
  }, []);
  useEffect(() => { showHandle(); return () => { if (handleTimer.current) window.clearTimeout(handleTimer.current); }; }, [showHandle, cartCollapsed]);
  const onHandleDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    showHandle();
    const width = cartPanelRef.current?.getBoundingClientRect().width ?? 300;
    cartDrag.current = { startX: event.clientX, startWidth: width, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = cartDrag.current;
    if (!drag || cartPinned || cartCollapsed) return;
    const delta = drag.startX - event.clientX;
    if (!drag.moved && Math.abs(delta) < 6) return;
    drag.moved = true;
    const max = Math.max(260, Math.round(window.innerWidth * 0.6));
    setCartWidth(Math.min(max, Math.max(200, Math.round(drag.startWidth + delta))));
  };
  const onHandleUp = () => {
    const drag = cartDrag.current;
    cartDrag.current = null;
    if (!drag) return;
    showHandle();
    if (drag.moved) {
      // Zu schmal für eine einzeilige Warenkorbzeile -> vorhandener Zuklappmodus statt Umbruch.
      const width = cartPanelRef.current?.getBoundingClientRect().width ?? CART_MIN_ROW_WIDTH;
      if (width < CART_MIN_ROW_WIDTH) {
        setCartWidth(CART_MIN_ROW_WIDTH);
        saveJSON(CART_WIDTH_KEY, CART_MIN_ROW_WIDTH);
        setCartCollapsed(true);
        saveJSON(CART_COLLAPSED_KEY, true);
        return;
      }
      setCartWidth((value) => { saveJSON(CART_WIDTH_KEY, value); return value; });
      return;
    }
    toggleCart();
  };
  // Bilder an/aus gilt für die gerade gewählte Warengruppe (bzw. ★-Ansicht), nicht mehr für alle.
  const imageGroupKey = search.trim() ? '__suche__' : activeCat;
  const showImages = imagesByGroup[imageGroupKey] ?? defaultShowImages;
  const toggleImages = () => setImagesByGroup((map) => {
    const next = { ...map, [imageGroupKey]: !(map[imageGroupKey] ?? defaultShowImages) };
    saveJSON(TILE_IMAGES_BY_GROUP_KEY, next);
    return next;
  });
  const [dragSource, setDragSource] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const touchDrag = useRef<{ pointerId: number; productId: string } | null>(null);

  function resetProductDrag() {
    touchDrag.current = null;
    setDragSource(null);
    setDragOver(null);
  }

  function touchProductAt(event: ReactPointerEvent<HTMLDivElement>) {
    const tile = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-product-drag-id]');
    return tile && event.currentTarget.contains(tile) ? tile.dataset.productDragId : undefined;
  }

  function startTouchProductDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragMode || favoriteEdit || event.pointerType !== 'touch' || !event.isPrimary) return;
    const productId = touchProductAt(event);
    if (!productId) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    touchDrag.current = { pointerId: event.pointerId, productId };
    setDragSource(productId);
  }

  function moveVisibleProduct(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    if (!favoritesActive) {
      onMoveProduct?.(sourceId, targetId);
      return;
    }

    setFavoriteIds(ids => {
      const source = ids.indexOf(sourceId);
      const target = ids.indexOf(targetId);
      if (source < 0 || target < 0) return ids;
      const next = [...ids];
      next.splice(source, 1);
      next.splice(target, 0, sourceId);
      saveFavorites(next);
      return next;
    });
  }

  function finishTouchProductDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = touchDrag.current;
    if (drag?.pointerId !== event.pointerId) return;
    const targetId = touchProductAt(event);
    if (targetId) moveVisibleProduct(drag.productId, targetId);
    resetProductDrag();
  }

  const currentCashBalance = useMemo(() => {
    if (!activeSession) return 0;
    const cashSales = sessionTransactions(transactions, activeSession)
      .filter(tx => tx.paymentMethod === 'cash')
      .reduce((sum, tx) => sum + tx.total, 0);
    const entries = activeSession.entries.reduce((sum, entry) => sum + (entry.type === 'deposit' ? entry.amount : -entry.amount), 0);
    const stornoCash = stornos.filter((entry) => entry.cashSessionId === activeSession.id)
      .reduce((sum, entry) => sum + entry.cashEffect, 0);
    return Math.round((activeSession.openingBalance + cashSales + entries + stornoCash) * 100) / 100;
  }, [activeSession, transactions, stornos]);

  const requestDailyClose = useCallback(async () => {
    if (!activeSession) return;
    const unused = !activeSession.entries.length && !activeSession.corrections.length &&
      sessionTransactions(transactions, activeSession).length === 0;
    // Preserve the original rule: no official close for an empty, unfunded till.
    if (!unused || activeSession.openingBalance !== 0) {
      setShowCloseDialog(true);
      return;
    }
    alert(`Sie haben in dieser Kassensitzung keine Buchungen oder Kassenbewegungen getätigt. Ihr Anfangsbestand beträgt ${activeSession.openingBalance.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}. Es wird kein Tagesabschluss erstellt.`);
    try {
      await onDiscardEmptySession();
      setShowOpenDialog(true);
    } catch (error) {
      alert((error as { message?: string }).message ?? 'Die unbenutzte Kasse konnte nicht in der Cloud verworfen werden. Bitte Verbindung prüfen.');
    }
  }, [activeSession, transactions, onDiscardEmptySession]);

  useEffect(() => {
    // Der Öffnungsdialog wird ausschließlich nach einem wirklich bestätigten
    // Tagesabschluss erneut angezeigt. Änderungen der Sitzung durch Import
    // oder Synchronisierung dürfen einen bereits geöffneten Dialog weder
    // schließen noch erneut auslösen.
    if (!activeSession && openDialogAfterConfirmedClose.current) {
      openDialogAfterConfirmedClose.current = false;
      setShowOpenDialog(true);
    }
  }, [activeSession?.id]);

  useEffect(() => {
    if (!headerAction) return;
    // Aktion (z. B. Tagesabschluss aus dem Reset-Dialog) ohne angemeldeten Mitarbeiter:
    // Anmeldefenster zeigen; die Aktion bleibt vorgemerkt und startet nach der Anmeldung.
    if (activeSession && !currentStaff) { setShowOpenDialog(true); return; }
    if (!activeSession || !currentStaff) return;
    if (headerAction === 'deposit' || headerAction === 'withdrawal') {
      setCashEntryType(headerAction);
    } else if (headerAction === 'pfand') {
      setShowPfandRetoure(true);
    } else if (headerAction === 'correction') {
      if (currentCashBalance > 0) setShowCorrection(true);
    } else if (headerAction === 'close') {
      void requestDailyClose();
    }
    onHeaderActionConsumed?.();
  }, [headerAction, activeSession, currentStaff, onHeaderActionConsumed, currentCashBalance, requestDailyClose]);

  const currentLocation: Location = activeSession?.location ?? (selectedLocation ?? 'Friedrichshafen');

  const shownCategories = useMemo(
    () => [...categories].filter((c) => c.id !== SHOT_CATEGORY_ID).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );
  const favoritesActive = activeCat === FAVORITES_ID && !search.trim();

  const visibleProducts = useMemo(() => {
    let list = products.filter((p) => p.available && soldAt(p, currentLocation));
    if (search.trim()) {
      list = list.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));
    } else if (activeCat === FAVORITES_ID) {
      // Markierte Favoriten in ihrer gespeicherten Reihenfolge.
      // Beim Bearbeiten bleiben auch gerade abgewählte sichtbar (bis „✓ Fertig“).
      const shownIds = favoriteEdit && favoriteEditShown
        ? [...favoriteEditShown, ...favoriteIds.filter((id) => !favoriteEditShown.includes(id))]
        : favoriteIds;
      list = list.filter((p) => shownIds.includes(p.id));
      if (sortMode === 'manual') return [...list].sort((a, b) => shownIds.indexOf(a.id) - shownIds.indexOf(b.id));
    } else if (activeCat) {
      list = list.filter((p) => p.categoryId === activeCat);
    }
    // A–Z / Z–A keeps marked articles together: first Schnaps, then Likör, then the rest.
    const kindRank = (p: Product) => p.spiritType === 'schnaps' ? 0 : p.spiritType === 'likoer' ? 1 : 2;
    return [...list].sort(sortMode === 'asc'
      ? (a, b) => kindRank(a) - kindRank(b) || a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })
      : sortMode === 'desc'
        ? (a, b) => kindRank(a) - kindRank(b) || b.name.localeCompare(a.name, 'de', { sensitivity: 'base' })
        : (a, b) => a.sortOrder - b.sortOrder);
  }, [products, currentLocation, activeCat, search, sortMode, favoriteIds, favoriteEdit, favoriteEditShown]);

  function addToCart(product: Product, shot: ShotOption | null = null, customPrice?: number) {
    if (!soldAt(product, currentLocation)) return;
    const basePrice = customPrice !== undefined ? customPrice : product.prices[currentLocation];
    const unitPrice = basePrice + (shot?.price ?? 0);
    const unitPfand = product.pfand[currentLocation];

    setCart((prev) => {
      const existingIdx = prev.findIndex((c) =>
        c.product.id === product.id &&
        ((c.shot?.id ?? 'none') === (shot?.id ?? 'none')) &&
        c.unitPrice === unitPrice
      );
      if (existingIdx >= 0) {
        return prev.map((c, i) => i === existingIdx ? { ...c, quantity: c.quantity + 1 } : c);
      }
      return [...prev, { product, quantity: 1, shot, unitPrice, unitPfand }];
    });
  }

  function addPfandRetoureToCart(amount: number, count: number) {
    const perUnit = count > 0 ? amount / count : amount;
    const item: CartItem = {
      product: { ...PFAND_RETOURE_PRODUCT, name: `Pfand-Retoure` },
      quantity: count,
      shot: null,
      unitPrice: -perUnit,
      unitPfand: 0,
      isPfandRetoure: true,
    };
    setCart((prev) => [...prev.filter((c) => !c.isPfandRetoure), item]);
  }

  function handleProductTap(product: Product) {
    if (product.hasIndividualPrice) {
      setPriceEntryProduct(product);
    } else {
      addToCart(product);
    }
  }

  // 24.11.: Kleine Meldung je hinzugefügtem Schuss (gleitet nach rechts raus,
  // ohne Fokus, blockiert keine Klicks).
  const [shotToast, setShotToast] = useState<{ id: number; text: string } | null>(null);
  const shotToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showShotToast(text: string) {
    if (shotToastTimer.current) clearTimeout(shotToastTimer.current);
    setShotToast({ id: Date.now(), text });
    shotToastTimer.current = setTimeout(() => setShotToast(null), 1800);
  }

  function handleShotSelect(shot: ShotOption) {
    // 24.11.: Fenster bleibt nach einer Auswahl offen (mehrfach dieselbe Sorte
    // oder verschiedene Sorten nacheinander). Nur „Alle Schüsse entfernen“ schließt.
    const target = shotCartIndex !== null ? cart[shotCartIndex] : undefined;
    if (shotCartIndex !== null && target && !target.isPfandRetoure) {
      const nextShot = applyShotChoice(target.shot, shot);
      const changed = (nextShot?.id ?? 'none') !== ((target.shot && target.shot.id !== 'none') ? target.shot.id : 'none');
      if (changed) {
        const count = shotParts(nextShot).filter((name) => name === shot.name).length;
        showShotToast(shot.id === REMOVE_ALL_SHOTS_ID ? 'Alle Schüsse entfernt' : `Schuss ${shot.name} hinzugefügt · ${count}× ${shot.name}`);
        // Bei Menge > 1 wird ein Getränk abgetrennt und steht direkt dahinter.
        const nextIndex = target.quantity > 1 ? shotCartIndex + 1 : shotCartIndex;
        applyShotToCart(shotCartIndex, shot);
        setShotCartIndex(nextIndex);
      }
      return;
    }
    if (shotCartIndex !== null) applyShotToCart(shotCartIndex, shot);
    setShotProduct(null);
    setShotCartIndex(null);
  }

  function applyShotToCart(shotCartIndex: number, shot: ShotOption) {
    {
      setCart((prev) => prev.flatMap((item, index) => {
        if (index !== shotCartIndex || item.isPfandRetoure) return [item];
        const oldShotPrice = item.shot && item.shot.id !== 'none' ? item.shot.price : 0;
        // Mehrere Schüsse: jede Auswahl kommt dazu („Glühwein + Rum + Whiskey“).
        // „Ohne Schuss“ ändert nichts, „Alle Schüsse entfernen“ setzt zurück.
        const nextShot = applyShotChoice(item.shot, shot);
        if ((nextShot?.id ?? 'none') === ((item.shot && item.shot.id !== 'none') ? item.shot.id : 'none')) return [item];
        const updated = { ...item, quantity: 1, shot: nextShot, unitPrice: Math.round((item.unitPrice - oldShotPrice + (nextShot?.price ?? 0)) * 100) / 100 };
        return item.quantity > 1 ? [{ ...item, quantity: item.quantity - 1 }, updated] : [updated];
      }));
    }
  }

  function inc(index: number) {
    setCart((prev) => prev.map((c, i) => i === index ? { ...c, quantity: c.quantity + 1 } : c));
  }
  function dec(index: number) {
    setCart((prev) =>
      prev
        .map((c, i) => i === index ? { ...c, quantity: c.quantity - 1 } : c)
        .filter((c) => c.quantity > 0),
    );
  }
  function setQuantity(index: number, quantity: number) {
    if (!Number.isInteger(quantity) || quantity < 1) return;
    setCart((prev) => prev.map((c, i) => i === index ? { ...c, quantity } : c));
  }
  function removeItem(index: number) {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }
  function clearCart() {
    setCart([]);
  }

  const cartCount = cart.reduce((sum, c) => sum + c.quantity, 0);
  const cartTotal = Math.round(cart.reduce((sum, c) => sum + (c.isPfandRetoure ? c.unitPrice : c.unitPrice + c.unitPfand) * c.quantity, 0) * 100) / 100;

    async function handleCheckoutComplete(transactions: Transaction[]): Promise<'queued-online' | 'queued-offline' | 'test'> {
    const result = await onCheckout(transactions);
    setCheckoutCommitted(true);
    return result;
  }

  function closeCheckout() {
    setShowCheckout(false);
    if (checkoutCommitted) {
      setCart([]);
      setCheckoutCommitted(false);
    }
  }

  /** Booking saved: close the dialog and empty the cart immediately. Done
   * explicitly here (not via closeCheckout) because `checkoutCommitted` from
   * this render may still be stale, which would leave a booked cart behind. */
  function finishCheckout(result: CheckoutSaveResult, hint?: string) {
    setShowCheckout(false);
    setCart([]);
    setCheckoutCommitted(false);
    const id = Date.now();
    if (result === 'queued-offline') {
      setCheckoutNotice({ id, tone: 'warn', title: 'Zahlung erfolgreich – offline gebucht', detail: hint ? `${hint} · wird übertragen, sobald wieder Internet da ist` : 'Wird übertragen, sobald wieder Internet da ist.' });
    } else if (result === 'test') {
      setCheckoutNotice({ id, tone: 'warn', title: 'Testbuchung – wird nicht gespeichert', detail: hint });
    } else {
      setCheckoutNotice({ id, tone: 'success', title: 'Zahlung erfolgreich', detail: hint });
    }
  }

  return (
    <div className="flex h-full flex-col gap-2 sm:gap-3">
      {/* Portrait tablet: roughly 65% product area / 35% persistent cart.
          Small phones stack because a 200px-wide cart would be unusable. */}
      <div style={cartWidth && !cartCollapsed ? { ['--cart-w' as string]: `${cartWidth}px` } : undefined}
        className={`grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto sm:overflow-hidden lg:gap-3 ${cartCollapsed
        ? 'sm:grid-cols-[minmax(0,1fr)_9.5rem] lg:grid-cols-[minmax(0,1fr)_11rem]'
        : cartWidth
          ? 'sm:grid-cols-[minmax(0,1fr)_var(--cart-w)]'
          : 'sm:grid-cols-[minmax(0,1.85fr)_minmax(220px,1fr)] lg:grid-cols-[minmax(0,2.15fr)_minmax(250px,1fr)]'}`}>
        {/* Left: products area */}
        <div className="flex min-h-0 min-w-0 flex-col sm:overflow-hidden">
          {/* Warengruppen: eine schmale Leiste zum Wischen, Favoriten zuerst. Spart Platz für die Artikel. */}
          <div role="tablist" aria-label="Warengruppen"
            className="mb-2 flex shrink-0 snap-x gap-2 overflow-x-auto overscroll-x-contain px-1 py-1 [scrollbar-width:thin]">
            <button type="button" role="tab" aria-selected={favoritesActive} aria-label="Favoriten" title="Favoriten"
              onClick={() => {
                setSearch(''); setDragMode(false);
                if (favoritesActive) {
                  const back = shownCategories.some((c) => c.id === lastCategoryRef.current) ? lastCategoryRef.current : shownCategories[0]?.id;
                  if (back) setActiveCat(back);
                } else {
                  if (activeCat !== FAVORITES_ID) lastCategoryRef.current = activeCat;
                  setActiveCat(FAVORITES_ID);
                }
              }}
              className={`flex h-11 w-11 shrink-0 snap-start items-center justify-center rounded-xl shadow-sm transition active:scale-[0.98] ${favoritesActive ? 'woodmo-cat-active bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'bg-slate-200 text-slate-600 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600'}`}>
              <Star className="h-5 w-5" />
            </button>
            {shownCategories.map((cat) => (
              <button key={cat.id} type="button" role="tab" aria-selected={activeCat === cat.id && !search}
                onClick={() => { setActiveCat(cat.id); setSearch(''); setDragMode(false); resetProductDrag(); }}
                className={`flex h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-sm font-bold shadow-sm transition active:scale-[0.98] sm:text-base ${activeCat === cat.id && !search ? 'woodmo-cat-active bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'bg-slate-200 text-slate-600 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600'}`}>
                <DynamicIcon name={cat.icon} className="h-4 w-4 shrink-0" />
                <span>{cat.name}</span>
              </button>
            ))}
          </div>

          {/* Werkzeuge in einer Reihe: Suche · Sortierung · Kacheln verschieben · Bilder an/aus */}
          <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
            <div className="relative w-full max-w-[15rem]">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Artikel suchen..."
                className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-base text-gray-900 placeholder-gray-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-400/40 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:focus:border-white sm:text-sm" />
            </div>
            <select aria-label="Kassenartikel sortieren" value={sortMode}
              onChange={event => { setSortMode(event.target.value as 'manual' | 'asc' | 'desc'); setDragMode(false); }}
              className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-xs font-semibold text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200">
              <option value="manual">Eigene Reihenfolge</option>
              <option value="asc">Aufsteigend (A–Z)</option>
              <option value="desc">Absteigend (Z–A)</option>
            </select>
            <button type="button" aria-pressed={favoriteEdit} disabled={!favoriteEdit && favoritesActive && visibleProducts.length === 0}
              onClick={() => {
                if (!favoriteEdit) {
                  setFavoriteEditShown([...favoriteIds]);
                } else {
                  setFavoriteEditShown(null);
                }
                setFavoriteEdit((v) => !v); setDragMode(false);
              }}
              title="Artikel als Favorit markieren oder entfernen"
              className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition disabled:opacity-50 ${favoriteEdit
                ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
              <Star className="h-3.5 w-3.5" /> {favoriteEdit ? '✓ Fertig' : favoritesActive ? 'Favoriten abwählen' : 'Favoriten wählen'}
            </button>
            {visibleProducts.length > 1 && !search.trim() && !favoriteEdit && (
              <button type="button" aria-pressed={dragMode}
                onClick={() => { resetProductDrag(); if (!dragMode) setSortMode('manual'); setDragMode(v => !v); }}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                  dragMode
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                    : 'border-dashed border-slate-400 text-slate-500 hover:bg-slate-100 dark:border-slate-500 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}>
                <Move className="h-3.5 w-3.5" /> {dragMode ? '✓ Fertig verschieben' : 'Kacheln verschieben'}
              </button>
            )}
            <button type="button" aria-pressed={!showImages} onClick={toggleImages}
              title={showImages ? 'Nur in dieser Warengruppe: kompakte Kacheln ohne Bilder' : 'Nur in dieser Warengruppe: Kacheln mit Bildern'}
              className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-600 transition hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700">
              {showImages ? <ImageOff className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
              {showImages ? 'Bilder aus' : 'Bilder an'}
            </button>
            {search.trim() && <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">Suchergebnisse für „{search}“</span>}
          </div>
          {favoriteEdit && (
            <p role="status" className="mb-2 w-fit max-w-full shrink-0 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:border-amber-500/60 dark:bg-amber-900/20 dark:text-amber-200">
              {favoritesActive
                ? '★ Antippen zum Abwählen.'
                : '★ Antippen zum Markieren.'}
            </p>
          )}

          {/* Product grid */}
          <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {visibleProducts.length === 0 ? (
              <div className="flex h-full items-center justify-center text-gray-400 dark:text-gray-500">
                <p className="max-w-sm text-center text-sm">{favoritesActive ? 'Noch keine Favoriten. In einer Warengruppe „Favoriten wählen“ antippen.' : 'Keine Artikel gefunden'}</p>
              </div>
            ) : (
              <div onPointerDown={startTouchProductDrag}
                onPointerMove={(event) => {
                  if (touchDrag.current?.pointerId === event.pointerId) setDragOver(touchProductAt(event) ?? null);
                }}
                onPointerUp={finishTouchProductDrag}
                onLostPointerCapture={(event) => {
                  if (touchDrag.current?.pointerId === event.pointerId) resetProductDrag();
                }}
                className={showImages
                ? 'grid grid-cols-2 gap-2 min-[1040px]:grid-cols-3 min-[1420px]:grid-cols-4 min-[1740px]:grid-cols-5'
                : 'grid grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] gap-1.5'}>
                {visibleProducts.map((product) => (
                  <div key={product.id} className="relative grid min-w-0">
                  <ProductTile
                    compact={!showImages}
                    product={product}
                    location={currentLocation}
                    onAdd={favoriteEdit ? toggleFavorite : handleProductTap}
                    disabled={favoriteEdit ? false : !activeSession || !currentStaff}
                    dragMode={dragMode && !favoriteEdit}
                    onDragStart={(id) => setDragSource(id)}
                    onDragOver={(id) => setDragOver(id)}
                    onDrop={(targetId) => {
                      if (dragSource) moveVisibleProduct(dragSource, targetId);
                      resetProductDrag();
                    }}
                    onDragEnd={resetProductDrag}
                    isDraggedOver={dragOver === product.id}
                    isDragging={dragSource === product.id}
                  />
                  {favoriteEdit && (
                    <span aria-hidden="true" className={`pointer-events-none absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full text-lg leading-none shadow ${favoriteIds.includes(product.id) ? 'bg-amber-400 text-slate-950' : 'bg-slate-700/80 text-white'}`}>
                      {favoriteIds.includes(product.id) ? '★' : '☆'}
                    </span>
                  )}
                  </div>
                ))}
              </div>
            )}
            {(!activeSession || !currentStaff) && visibleProducts.length > 0 && !favoriteEdit && (
              <div className="pointer-events-none absolute inset-0 flex items-start justify-center pt-8">
                <div className="pointer-events-auto flex items-center gap-2 rounded-xl bg-black/80 px-4 py-2.5 text-sm font-semibold text-white shadow-lg backdrop-blur">
                  <Lock className="h-4 w-4" />
                  {!activeSession ? 'Bitte zuerst Kasse eröffnen, um Artikel zu verkaufen' : 'Bitte zuerst als Mitarbeiter anmelden'}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: cart */}
        <div ref={cartPanelRef} className={`relative flex min-w-0 flex-col rounded-2xl [container-type:inline-size] border border-emerald-700/20 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:h-full sm:min-h-0 ${cartCollapsed ? '' : 'min-h-56'}`}>
          {/* Griff am linken Rand (Hoch- und Querformat): antippen = zu-/aufklappen,
              seitlich ziehen = Warenkorb breiter/schmaler (nicht, wenn fixiert). */}
          {!handleVisible && (
            <button type="button" onClick={showHandle} aria-label="Warenkorb-Griff anzeigen"
              title="Antippen: Griff zum Zu-/Aufklappen anzeigen"
              className="absolute left-0 top-1/2 z-10 hidden h-24 w-3 -translate-y-1/2 items-center justify-center rounded-r-full bg-slate-400/40 transition hover:bg-slate-400/70 dark:bg-white/20 sm:flex" />
          )}
          {handleVisible && <button type="button" onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={() => { cartDrag.current = null; }}
            aria-label={cartCollapsed ? 'Warenkorb aufklappen (Pfeil)' : 'Warenkorb zuklappen (Pfeil)'}
            title={cartCollapsed ? 'Antippen: aufklappen' : cartPinned ? 'Antippen: zuklappen (Breite fixiert)' : 'Antippen: zuklappen · Ziehen: Breite ändern'}
            className={`absolute left-0 top-1/2 z-10 hidden h-20 w-10 -translate-x-1/2 -translate-y-1/2 touch-none select-none items-center justify-center rounded-full border-2 border-slate-400 bg-white text-slate-800 shadow-lg transition hover:bg-slate-100 dark:border-white/70 dark:bg-slate-900 dark:text-white sm:flex ${!cartCollapsed && !cartPinned ? 'cursor-ew-resize' : ''}`}>
            {cartCollapsed ? <ChevronLeft className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
          </button>}
          <div className="shrink-0 border-b border-gray-200 p-2.5 dark:border-gray-700 sm:p-3">
            {/* Kopf: Titel + Anzahl, Fixieren, Leeren. Zu-/Aufklappen über den Griff an der Kante;
                der Knopf „Zu/Auf“ erscheint nur auf schmalen Handy-Bildschirmen (dort gibt es keinen Griff). */}
            <div className="flex min-w-0 items-center gap-2">
              <ShoppingCart className="h-5 w-5 shrink-0 text-slate-700 dark:text-slate-200" />
              {!cartCollapsed && <h2 className="min-w-0 truncate font-bold text-gray-900 dark:text-gray-100">Warenkorb</h2>}
              {cartCount > 0 && <span className="shrink-0 rounded-full bg-slate-900 px-2 py-0.5 text-xs font-bold text-white dark:bg-white dark:text-slate-900">{cartCount}</span>}
              {!cartCollapsed && (
                <button type="button" onClick={togglePinned} aria-pressed={cartPinned}
                  aria-label={cartPinned ? 'Warenkorb-Breite lösen' : 'Warenkorb-Breite fixieren'}
                  title={cartPinned ? 'Breite ist fixiert – antippen zum Lösen' : 'Breite fixieren'}
                  className={`ml-auto hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 transition active:scale-[0.98] sm:flex ${cartPinned ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900' : 'border-slate-300 text-slate-500 dark:border-slate-600 dark:text-slate-300'}`}>
                  {cartPinned ? <Pin className="h-5 w-5" /> : <PinOff className="h-5 w-5" />}
                </button>
              )}
              {cart.length > 0 && !cartCollapsed && (
                <button type="button" onClick={clearCart}
                  className="ml-auto flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-50 sm:ml-0 dark:hover:bg-red-900/30">
                  <Trash2 className="h-3.5 w-3.5" /> Leeren
                </button>
              )}
            </div>
            <button type="button" onClick={toggleCart} aria-pressed={cartCollapsed}
              aria-label={cartCollapsed ? 'Warenkorb aufklappen' : 'Warenkorb zuklappen'}
              className="mt-2 flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border-2 border-slate-400 px-3 py-2 text-sm font-bold text-slate-800 shadow-sm transition hover:bg-slate-100 active:scale-[0.98] dark:border-white/60 dark:text-white dark:hover:bg-white/10 sm:hidden">
              {cartCollapsed ? <PanelRightOpen className="h-5 w-5 shrink-0" /> : <PanelRightClose className="h-5 w-5 shrink-0" />}
              {cartCollapsed ? 'Auf' : 'Zu'}
            </button>
            <div className={`mt-2 grid gap-2 ${cartCollapsed ? 'grid-cols-2 sm:grid-cols-1' : 'grid-cols-2'}`}>
              <button type="button"
                onClick={() => setShowPfandRetoure(true)}
                disabled={!activeSession || !currentStaff}
                aria-label="Pfand-Retoure erfassen"
                title="Pfand-Retoure direkt während des Verkaufs erfassen"
                className="flex min-h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-green-500 bg-green-400 px-2 py-1.5 text-center text-xs font-bold leading-tight text-slate-950 shadow-sm transition hover:bg-green-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm">
                <Recycle className="h-4 w-4 shrink-0" />
                <span>Pfand-Retoure</span>
              </button>
              <button type="button"
                onClick={() => setShowBonliste(true)}
                disabled={!activeSession || !currentStaff}
                aria-label="Bonliste öffnen und Bon stornieren"
                title="Letzte fünf Originalbons ansehen und Bar- oder Kartenbuchung begründet stornieren"
                className="flex min-h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-sky-400/70 bg-sky-700 px-2 py-1.5 text-center text-xs font-bold leading-tight text-white shadow-sm transition hover:bg-sky-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm">
                <ClipboardList className="h-4 w-4 shrink-0" />
                <span>Bonliste / Storno</span>
              </button>
            </div>
          </div>

          {cartCollapsed ? (
            cart.length === 0 ? (
              <button type="button" onClick={toggleCart} aria-label="Warenkorb aufklappen"
                className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-2 py-3 text-center hover:bg-gray-50 dark:hover:bg-gray-700/40">
                <PanelRightOpen className="h-5 w-5 text-slate-400" />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Tippen zum Aufklappen</span>
              </button>
            ) : (
              // Kurzliste der Positionen; Schuss lässt sich auch zugeklappt wählen.
              <ol className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-1.5 py-1.5">
                {cart.map((item, index) => (
                  <li key={index} className="rounded-lg border border-slate-200 px-1.5 py-1 text-xs dark:border-slate-700">
                    <div className="flex min-w-0 items-baseline gap-1">
                      <span className="shrink-0 font-bold text-slate-400">{index + 1}.</span>
                      <span className={`min-w-0 truncate font-semibold ${item.isPfandRetoure ? 'text-green-600 dark:text-green-400' : 'text-slate-900 dark:text-slate-100'}`}>
                        {item.quantity > 1 ? `${item.quantity}× ` : ''}{item.isPfandRetoure ? 'Pfand-Retoure' : item.product.name}
                      </span>
                    </div>
                    {!item.isPfandRetoure && item.product.hasShot && (
                      <button type="button" onClick={() => { setShotCartIndex(index); setShotProduct(item.product); }}
                        aria-label={`Schuss für Position ${index + 1} wählen`}
                        className={`mt-1 min-h-8 w-full truncate rounded-md px-1.5 py-1 text-[11px] font-bold transition active:scale-[0.97] bg-blue-600 text-white hover:bg-blue-700`}>
                        {item.shot && item.shot.id !== 'none' ? `+ ${item.shot.name}` : '+ Schuss'}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )
          ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1 sm:px-3">
            {cart.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">Noch keine Artikel im Warenkorb</p>
            )}
            {cart.map((item, index) => (
              <CartItemRow key={index} item={item} location={currentLocation} onInc={() => inc(index)} onDec={() => dec(index)} onSetQuantity={(quantity) => setQuantity(index, quantity)} onRemove={() => removeItem(index)} onEditShot={item.product.isPfandArticle || item.product.hasShot ? () => { setShotCartIndex(index); setShotProduct(item.product); } : undefined} />
            ))}
          </div>
          )}

          <div className="shrink-0 border-t border-gray-200 p-2 dark:border-gray-700 sm:p-3">
            {cartCollapsed && (
              <div className="rounded-lg bg-slate-100 px-2 py-1.5 text-center dark:bg-slate-900/60">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">{cartCount === 0 ? 'Keine Artikel' : `${cartCount} Artikel`}</div>
                <div className={`text-lg font-extrabold leading-tight ${cartTotal < 0 ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}`}>{formatCurrency(cartTotal)}</div>
              </div>
            )}
            {cart.length > 0 && !cartCollapsed && <div className="max-h-[45dvh] overflow-y-auto"><CartSummary items={cart} location={currentLocation} /></div>}
            {cart.length > 0 && (
              <button
                onClick={() => activeSession && currentStaff && setShowCheckout(true)}
                disabled={!activeSession || !currentStaff}
                className={`mt-2 min-h-11 w-full rounded-xl px-3 py-2.5 text-sm font-bold text-white shadow-lg transition active:scale-95 ${activeSession && currentStaff ? 'bg-emerald-800 ring-1 ring-emerald-500/60 hover:bg-emerald-900' : 'cursor-not-allowed bg-gray-400 dark:bg-gray-600'}`}
              >
                {activeSession && currentStaff ? 'Bezahlen' : 'Bezahlen (Anmeldung erforderlich)'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Dialogs */}
      {showOpenDialog && (
        <CashOpeningDialog existingSession={activeSession} openSessions={openSessionsByLocation} onContinueAt={(loc) => { onContinueSessionAt?.(loc); setShowOpenDialog(false); }} onSave={async (loc, bal) => { if (!activeSession || activeSession.location !== loc) { /* 3.47.9: anderer Standort gewählt -> dort wirklich eröffnen (vorher blieb still die alte Kasse aktiv) */ const ok = await onOpenCash(loc, bal); if (!ok) return false; } setShowOpenDialog(false); return true; }} onClose={() => { setShowOpenDialog(false); onHeaderActionConsumed?.(); onHome?.(); }} defaultLocation={currentLocation} staffUsers={staffUsers} currentStaff={currentStaff} online={online} lastStaffId={lastStaffId} onStaffAuthenticated={onStaffAuthenticated} onSetInitialCredentials={onSetInitialCredentials} onConfigureSecurity={onConfigureStaffSecurity} onResetStaffPassword={onResetStaffPassword} openingBalanceSuggestions={openingBalanceSuggestions} openingBalanceDates={openingBalanceDates} />
      )}
      {showCorrection && activeSession && (
        <CashCorrectionDialog session={activeSession} currentCashBalance={currentCashBalance} onSave={(amt, reason) => { onCorrectOpening(amt, reason); setShowCorrection(false); }} onClose={() => setShowCorrection(false)} />
      )}
      {cashEntryType && activeSession && (
        <CashEntryDialog session={activeSession} currentCashBalance={currentCashBalance} type={cashEntryType} onSave={(amt, reason) => { onCashEntry(cashEntryType, amt, reason); setCashEntryType(null); }} onClose={() => setCashEntryType(null)} />
      )}
      {showBonliste && activeSession && currentStaff && (
        <BonlisteDialog
          session={activeSession}
          transactions={transactions}
          stornos={stornos}
          staff={currentStaff}
          currentCashBalance={currentCashBalance}
          online={online}
          testMode={testMode}
          cloudReady={stornoStatus === 'ready' && stornoServiceReady}
          cloudError={stornoError}
          onClose={() => setShowBonliste(false)}
          onCommit={onCommitStorno}
        />
      )}
      {showPfandRetoure && activeSession && currentStaff && (
        <PfandRetoureDialog
          session={activeSession}
          pfandSettings={pfandSettings}
          onSave={(amount, count) => {
            addPfandRetoureToCart(amount, count);
            setShowPfandRetoure(false);
          }}
          onClose={() => setShowPfandRetoure(false)}
        />
      )}
      {closeNotice && (
        <div className="fixed inset-x-0 top-4 z-[70] flex justify-center px-4">
          <div role="status" className="w-full max-w-md rounded-2xl border-2 border-green-500 bg-white p-4 shadow-2xl dark:bg-gray-900">
            <p className="text-base font-bold text-gray-900 dark:text-gray-100">Tagesabschluss {closeNotice.receipt ?? ''} abgeschlossen</p>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{closeNotice.withdrawal > 0 ? `Mit Entnahme ${closeNotice.withdrawal.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}.` : 'Ohne Entnahme.'}</p>
            <p className={`mt-1 text-sm font-bold ${closeNotice.synced ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {closeNotice.synced ? '✓ Synchronisiert – in der Cloud bestätigt' : 'Testmodus – nicht in der Cloud gespeichert'}
            </p>
            <button type="button" onClick={finishCloseNotice} className="mt-3 w-full rounded-xl bg-slate-900 py-2.5 text-sm font-bold text-white dark:bg-white dark:text-slate-900">OK</button>
          </div>
        </div>
      )}
      {showCloseDialog && activeSession && (
        <DailyCloseDialog session={activeSession} transactions={transactions} stornos={stornos} currentStaff={currentStaff} onClose={async (bal, closingWithdrawalAmount, reason) => {
          // Set BEFORE awaiting: the active session can already disappear while the
          // close is confirmed; the opening dialog must still follow (Befund 17.11.2026).
          // 29.11.: Mit automatischer Abmeldung nach dem Abschluss (onAfterClose) kein neuer Öffnungsdialog.
          openDialogAfterConfirmedClose.current = !onAfterClose;
          const result = await onCloseCash(bal, closingWithdrawalAmount, reason);
          if (result.ok) {
            setShowCloseDialog(false);
            setCloseNotice({ receipt: result.receiptLabel, synced: !!result.synced, withdrawal: closingWithdrawalAmount });
          } else {
            openDialogAfterConfirmedClose.current = false;
          }
          return result;
        }} onCancel={() => setShowCloseDialog(false)} />
      )}
      {shotProduct && (
        <ShotSelectionDialog product={shotProduct} options={shotOptions} location={currentLocation} current={shotCartIndex !== null ? cart[shotCartIndex]?.shot ?? null : null} onSelect={handleShotSelect} onCancel={() => { setShotProduct(null); setShotCartIndex(null); }} />
      )}
      {shotToast && (
        <div key={shotToast.id} role="status" aria-live="polite"
          className="woodmo-shot-toast pointer-events-none fixed right-4 top-20 z-[60] rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg">
          {shotToast.text}
        </div>
      )}
      {priceEntryProduct && (
        <IndividualPriceDialog
          product={priceEntryProduct}
          onConfirm={(price) => {
            addToCart(priceEntryProduct, null, price);
            setPriceEntryProduct(null);
          }}
          onCancel={() => setPriceEntryProduct(null)}
        />
      )}
      {showCheckout && cart.length > 0 && (
        <CheckoutModal items={cart} location={currentLocation} cashAvailable={activeSession ? currentCashBalance : undefined} onComplete={handleCheckoutComplete} onPaid={finishCheckout} onCancel={closeCheckout} />
      )}
      {checkoutNotice && (checkoutNotice.tone === 'success' ? (
        // Kleine, dezente Erfolgsmeldung unten; blockiert nichts (pointer-events-none).
        <div key={checkoutNotice.id} role="status" aria-live="polite"
          className={`pointer-events-none fixed bottom-4 left-1/2 z-40 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border border-green-500/60 bg-green-600 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-opacity duration-500 ${checkoutNoticeFading ? 'opacity-0' : 'opacity-100'}`}>
          ✓ Zahlung erfolgreich{checkoutNotice.detail ? ` · ${checkoutNotice.detail}` : ''}
        </div>
      ) : (
        <div key={checkoutNotice.id} role="status" aria-live="polite"
          className={`pointer-events-none fixed left-1/2 top-1/2 z-40 w-[min(calc(100vw-2rem),36rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border-2 border-amber-400/70 bg-amber-50 px-5 py-4 text-center text-amber-900 shadow-2xl transition-opacity duration-700 dark:bg-amber-950 dark:text-amber-100 ${checkoutNoticeFading ? 'opacity-0' : 'opacity-100'}`}>
          <p className="text-lg font-bold leading-snug sm:text-xl">{checkoutNotice.title}</p>
          {checkoutNotice.detail && <p className="mt-1 text-2xl font-extrabold leading-tight sm:text-3xl">{checkoutNotice.detail}</p>}
        </div>
      ))}
    </div>
  );
}

function IndividualPriceDialog({ product, onConfirm, onCancel }: {
  product: Product;
  onConfirm: (price: number) => void;
  onCancel: () => void;
}) {
  const [priceInput, setPriceInput] = useState('');

  function confirm() {
    const val = parseFloat(priceInput.replace(',', '.')) || 0;
    if (val <= 0) return;
    onConfirm(val);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl dark:bg-gray-800" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center gap-2">
          <Euro className="h-5 w-5 text-amber-500" />
          <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">Individueller Preis</h3>
        </div>
        <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">{product.name}</p>
        <input
          value={priceInput}
          onChange={(e) => setPriceInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && confirm()}
          placeholder="Preis eingeben"
          inputMode="decimal"
          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-lg text-gray-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        />
        <div className="mt-4 flex gap-2">
          <button onClick={onCancel} className="flex-1 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600">
            Abbrechen
          </button>
          <button onClick={confirm} disabled={!priceInput.trim()} className="flex-1 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-amber-600 active:scale-95 disabled:opacity-50">
            Bestätigen
          </button>
        </div>
      </div>
    </div>
  );
}
