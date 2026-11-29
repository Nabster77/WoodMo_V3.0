import { useEffect, useState } from 'react';
import { IDLE_TEST_KEY, MIDNIGHT_PENDING_KEY, lastActivityAt } from '@/lib/idleGuard';

/** Nur im Testserver: Inaktivitätszeit verkürzen und „Mitternacht“ jetzt auslösen. Zählt selbst NICHT als Bedienung (data-no-activity). */
export function IdleTestPanel({ onSimulate }: { onSimulate: () => void }) {
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState(() => { try { return localStorage.getItem(IDLE_TEST_KEY) ?? ''; } catch { return ''; } });
  const [, setTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setTick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  const idleSeconds = Math.max(0, Math.floor((Date.now() - lastActivityAt()) / 1000));
  const choose = (value: string) => {
    setMinutes(value);
    try { if (value) localStorage.setItem(IDLE_TEST_KEY, value); else localStorage.removeItem(IDLE_TEST_KEY); } catch { /* ignore */ }
  };
  return (
    <div data-no-activity className="fixed bottom-2 left-2 z-[60] text-xs">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-amber-400/70 bg-amber-950/80 px-2 py-1 font-bold text-amber-200 opacity-80">Testzeit</button>
      ) : (
        <div className="w-64 space-y-2 rounded-xl border border-amber-400/70 bg-amber-950/95 p-3 text-amber-100 shadow-xl">
          <div className="flex items-center justify-between font-bold"><span>Test: Inaktivität / Mitternacht</span>
            <button type="button" onClick={() => setOpen(false)} aria-label="Schließen" className="px-1">✕</button></div>
          <label className="block">Inaktivität gilt ab
            <select value={minutes} onChange={(e) => choose(e.target.value)} className="mt-1 w-full rounded bg-black/40 px-2 py-1">
              <option value="">Normal (2 Stunden)</option>
              <option value="5">5 Minuten</option>
              <option value="1">1 Minute</option>
            </select>
          </label>
          <p>Letzte Bedienung vor {idleSeconds} s</p>
          <button type="button" onClick={() => { try { localStorage.setItem(MIDNIGHT_PENDING_KEY, '1'); } catch { /* ignore */ } onSimulate(); }}
            className="w-full rounded-lg bg-amber-500 px-2 py-2 font-extrabold text-black">Mitternacht jetzt simulieren</button>
          <p className="opacity-80">Prüft wie um 00:00: nur wenn lange genug nicht bedient wurde. Sonst passiert nichts.</p>
        </div>
      )}
    </div>
  );
}
