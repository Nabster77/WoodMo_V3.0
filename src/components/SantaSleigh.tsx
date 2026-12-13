import { useState } from 'react';
import { Gift } from 'lucide-react';

export const SANTA_OFF_KEY = 'woodmo_santa_off';

function readOff(): boolean {
  try { return localStorage.getItem(SANTA_OFF_KEY) === '1'; } catch { return false; }
}

/**
 * Decoration for the start screen only: a small Santa sleigh flies across the
 * top now and then and calls "Merry Christmas!". Purely visual, never takes
 * clicks, touches no data. Can be switched off with the small button (stored
 * on this device only). Hidden for users who prefer reduced motion.
 */
export function SantaSleigh() {
  const [off, setOff] = useState(readOff);
  const toggle = () => {
    const next = !off;
    setOff(next);
    try { localStorage.setItem(SANTA_OFF_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };
  return (
    <>
      {!off && (
        <div aria-hidden="true" data-testid="santa-sleigh" className="woodmo-santa pointer-events-none fixed left-0 top-[9vh] z-10 hidden motion-safe:block">
          <div className="woodmo-santa-bob relative">
            <div className="woodmo-santa-bubble absolute -top-9 left-24 whitespace-nowrap rounded-2xl bg-white px-3 py-1 text-xs font-extrabold text-red-700 shadow-md dark:bg-slate-100">
              Merry Christmas! 🎄
              <span className="absolute -bottom-1.5 left-6 h-3 w-3 rotate-45 bg-white dark:bg-slate-100" />
            </div>
            <svg width="270" height="80" viewBox="0 0 270 80" role="presentation">
              {/* reins */}
              <path d="M96 40 C130 34 150 34 178 38" stroke="#7a5a2e" strokeWidth="1.5" fill="none" />
              <path d="M178 38 C196 36 208 36 224 38" stroke="#7a5a2e" strokeWidth="1.5" fill="none" />
              {/* sleigh */}
              <path d="M10 48 L88 48 L82 62 L22 62 Z" fill="#b3202a" />
              <path d="M6 66 C30 74 80 74 92 62" stroke="#d9a441" strokeWidth="3" fill="none" strokeLinecap="round" />
              <rect x="22" y="40" width="22" height="9" rx="3" fill="#2f7d4f" />
              {/* santa */}
              <circle cx="62" cy="36" r="10" fill="#c8242f" />
              <circle cx="64" cy="22" r="6.5" fill="#f4d3b0" />
              <path d="M57 24 C60 31 68 31 71 24 C70 28 58 28 57 24Z" fill="#fff" />
              <path d="M57 20 C58 10 70 10 71 20 Z" fill="#c8242f" />
              <circle cx="71" cy="13" r="2.5" fill="#fff" />
              {/* reindeer */}
              {[[130, 0], [176, 1], [222, 2]].map(([x, i]) => (
                <g key={String(x)} className={`woodmo-santa-deer woodmo-santa-deer-${i}`}>
                  <ellipse cx={x} cy="42" rx="14" ry="8" fill="#8a5a33" />
                  <path d={`M${x - 10} 48 l-4 12 M${x - 4} 49 l-2 11 M${x + 6} 49 l2 11 M${x + 11} 47 l5 11`} stroke="#6e4725" strokeWidth="2.5" strokeLinecap="round" />
                  <path d={`M${x + 11} 38 l9 -9`} stroke="#8a5a33" strokeWidth="5" strokeLinecap="round" />
                  <circle cx={x + 22} cy="28" r="5.5" fill="#8a5a33" />
                  <path d={`M${x + 20} 23 l-3 -8 m3 3 l-5 -1 M${x + 24} 23 l3 -8 m-3 3 l5 -1`} stroke="#5b3a1d" strokeWidth="1.6" strokeLinecap="round" fill="none" />
                  <circle cx={x + 21} cy="27" r="1" fill="#111" />
                  {i === 2 && <circle cx={x + 27.5} cy="29.5" r="2.6" fill="#e5252a" />}
                </g>
              ))}
            </svg>
          </div>
        </div>
      )}
      <button type="button" onClick={toggle}
        title={off ? 'Weihnachtsmann einschalten' : 'Weihnachtsmann ausschalten'}
        aria-label={off ? 'Weihnachtsmann einschalten' : 'Weihnachtsmann ausschalten'} aria-pressed={!off}
        className={`gx-btn fixed right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-xl ${off ? 'opacity-50' : ''}`}>
        <Gift className="h-4 w-4" />
      </button>
    </>
  );
}
