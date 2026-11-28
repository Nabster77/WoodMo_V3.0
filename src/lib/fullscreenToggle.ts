// Doppelklick auf eine freie Fläche der installierten App schaltet zwischen Vollbild und Normalansicht um.
// Nur in der installierten App (Standalone/Fenster-Ansicht) oder wenn schon Vollbild aktiv ist. Doppelklicks auf
// Buttons, Felder, Links, Listen und Dialoge werden ignoriert, damit schnelles Tippen (z. B. Menge +) nie umschaltet.
const INTERACTIVE = 'button, a, input, select, textarea, label, summary, [role="button"], [role="dialog"], [role="menu"], [role="listbox"], [contenteditable="true"], table, [data-no-fullscreen-toggle]';

function installedAppView(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: window-controls-overlay)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch { return false; }
}

/** anywhere: auch im normalen Browser-Tab (Handy-Seite 28.11.); sonst nur in der installierten App. */
export function installFullscreenToggle(options: { anywhere?: boolean } = {}): () => void {
  const onDoubleClick = (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target as Element | null;
    if (!target || (target.closest && target.closest(INTERACTIVE))) return;
    // Sicherheitsnetz: nie in Dialogen/Overlays (fixed) und nie auf antippbaren Flächen (cursor: pointer) umschalten.
    for (let el: Element | null = target; el && el !== document.documentElement; el = el.parentElement) {
      const cs = window.getComputedStyle(el);
      if (cs.cursor === 'pointer' || cs.position === 'fixed') return;
    }
    const active = !!document.fullscreenElement;
    if (!active && !options.anywhere && !installedAppView()) return;
    try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
    if (active) {
      void document.exitFullscreen().catch(() => undefined);
    } else if (document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
    }
  };
  document.addEventListener('dblclick', onDoubleClick);
  return () => document.removeEventListener('dblclick', onDoubleClick);
}
