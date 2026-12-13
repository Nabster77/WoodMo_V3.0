import { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';

export const SANTA_OFF_KEY = 'woodmo_santa_off';

function readOff(): boolean {
  try { return localStorage.getItem(SANTA_OFF_KEY) === '1'; } catch { return false; }
}

interface Flight { id: number; top: number; dir: 'r' | 'l'; scale: number; seconds: number; bubble: boolean }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function Reindeer({ x, lead }: { x: number; lead?: boolean }) {
  return (
    <g transform={`translate(${x} 22)`}>
      {/* far legs */}
      <g className="woodmo-santa-leg woodmo-santa-leg-b" fill="#6e4725">
        <path d="M34 26 L38 40 L36 40 L31 27Z" /><rect x="34.8" y="39.5" width="4.6" height="3.2" rx="1" fill="#2b1a0c" />
        <path d="M9 26 L6 40 L8.5 40 L13 27Z" /><rect x="4.8" y="39.5" width="4.6" height="3.2" rx="1" fill="#2b1a0c" />
      </g>
      <path d="M3 14 C-2 12 -3 18 2 19" fill="#f3e6d0" />
      <ellipse cx="20" cy="19" rx="17" ry="9.5" fill="url(#wmDeer)" />
      <ellipse cx="22" cy="24" rx="11" ry="4" fill="#e3c398" opacity="0.8" />
      {/* near legs */}
      <g className="woodmo-santa-leg woodmo-santa-leg-a" fill="#8a5a33">
        <path d="M29 25 L33 40 L31 40 L26 26Z" /><rect x="29.5" y="39.5" width="4.6" height="3.2" rx="1" fill="#2b1a0c" />
        <path d="M13 25 L10 40 L12.5 40 L17 26Z" /><rect x="8.8" y="39.5" width="4.6" height="3.2" rx="1" fill="#2b1a0c" />
      </g>
      {/* neck + head */}
      <path d="M31 15 C35 12 38 8 40 4" stroke="#8a5a33" strokeWidth="8" strokeLinecap="round" fill="none" />
      <ellipse cx="44.5" cy="4" rx="6.8" ry="4.8" fill="#9a6a3d" transform="rotate(14 44.5 4)" />
      <ellipse cx="50" cy="6.3" rx="3.8" ry="3" fill="#c79a66" />
      <circle cx="52.6" cy="5.8" r="1.8" fill={lead ? '#e5252a' : '#2b1a0c'} />
      {lead && <circle cx="52.6" cy="5.8" r="3.2" fill="#ff5a5a" opacity="0.25" />}
      <circle cx="46" cy="2.6" r="1.1" fill="#111" /><circle cx="46.3" cy="2.3" r="0.35" fill="#fff" />
      <ellipse cx="40.5" cy="-0.5" rx="2.6" ry="1.2" fill="#7a4f2a" transform="rotate(-35 40.5 -0.5)" />
      {/* antlers */}
      <g stroke="#e8d9b8" strokeWidth="1.7" strokeLinecap="round" fill="none">
        <path d="M43 -0.5 L40 -9 M40 -9 L36 -12 M41 -5 L45 -9 M40 -9 L40.5 -14" />
        <path d="M46 -0.5 L46 -8 M46 -8 L49.5 -11 M46 -5 L43 -8" opacity="0.75" />
      </g>
      {/* harness + bell */}
      <path d="M29 12 C32 17 33 21 31.5 27" stroke="#b3202a" strokeWidth="2.2" fill="none" />
      <circle cx="31.4" cy="27.5" r="2.2" fill="#e5b93c" /><path d="M30.2 27.4 h2.4" stroke="#8a6a12" strokeWidth="0.6" />
    </g>
  );
}

function Sleigh() {
  return (
    <g>
      {/* runner */}
      <path d="M6 74 C32 86 82 86 100 66 C106 59 101 54 96 58" stroke="#e5b93c" strokeWidth="3.4" fill="none" strokeLinecap="round" />
      <path d="M30 70 V77 M70 70 V78" stroke="#e5b93c" strokeWidth="2.4" />
      {/* body */}
      <path d="M12 46 C14 64 26 70 44 70 L84 70 C92 64 97 56 99 44 C78 54 38 54 12 46Z" fill="url(#wmSleigh)" />
      <path d="M14 50 C40 58 80 58 97 48" stroke="#e5b93c" strokeWidth="2" fill="none" />
      <path d="M12 46 C3 44 3 34 12 33" stroke="#e5b93c" strokeWidth="3" fill="none" strokeLinecap="round" />
      {/* gift sack + presents */}
      <path d="M14 46 C8 30 20 22 30 28 C38 32 38 42 34 48Z" fill="#8a6a3c" />
      <path d="M17 28 C20 22 27 22 30 27" stroke="#6b4f27" strokeWidth="2" fill="none" />
      <rect x="22" y="33" width="9" height="9" rx="1" fill="#2f7d4f" /><path d="M26.5 33 V42 M22 37.5 H31" stroke="#f4d24a" strokeWidth="1.3" />
      <rect x="34" y="40" width="10" height="9" rx="1" fill="#3a6ea5" /><path d="M39 40 V49 M34 44.5 H44" stroke="#fff" strokeWidth="1.3" />
      {/* santa */}
      <ellipse cx="68" cy="38" rx="13" ry="12" fill="#c8242f" />
      <path d="M56 42 H80" stroke="#241a14" strokeWidth="3.2" /><rect x="65.5" y="40" width="5" height="4.2" fill="#e5b93c" />
      <path d="M57 30 C54 36 55 42 60 46" stroke="#fff" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      <circle cx="73" cy="20" r="8" fill="#f2cfa6" />
      <circle cx="75.6" cy="18.5" r="1" fill="#222" /><circle cx="77.8" cy="22" r="1.7" fill="#e58f86" />
      <path d="M65 22 C64 33 78 36 82 24 C79 28 74 28 70 25 C68 27 66 26 65 22Z" fill="#fff" />
      <path d="M64 18 C62 6 76 3 82 17Z" fill="#c8242f" /><path d="M63 18 C70 21 80 21 83 17" stroke="#fff" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      <circle cx="82" cy="6" r="3.3" fill="#fff" /><path d="M78 6 C79 9 82 10 84 8" stroke="#c8242f" strokeWidth="0" fill="none" />
      <path d="M78 34 C86 38 90 42 94 42" stroke="#c8242f" strokeWidth="4.5" fill="none" strokeLinecap="round" /><circle cx="95" cy="42.5" r="2.8" fill="#fff" />
      {/* reins */}
      <path d="M95 42 C115 40 125 42 138 44 M138 44 C160 40 170 42 192 44 M192 44 C212 40 224 42 246 44" stroke="#7a5a2e" strokeWidth="1.2" fill="none" />
    </g>
  );
}

/**
 * Decoration for the start screen only: Santa with sleigh and reindeer appears
 * at random places, flies through in a few seconds, disappears, and comes
 * back after 5-8 seconds; sometimes he calls "Merry Christmas!". Purely visual,
 * never takes clicks, touches no data. On by default; the small gift button
 * switches it off and on, the choice is kept on this device (also across
 * updates). Hidden for users who prefer reduced motion.
 */
export function SantaSleigh() {
  const [off, setOff] = useState(readOff);
  const [flight, setFlight] = useState<Flight | null>(null);
  const toggle = () => {
    const next = !off;
    setOff(next);
    if (next) setFlight(null);
    try { localStorage.setItem(SANTA_OFF_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (off) return;
    let timer: ReturnType<typeof setTimeout>;
    let n = 0;
    const launch = () => {
      const seconds = rand(6, 9);
      setFlight({ id: ++n, top: rand(4, 72), dir: Math.random() < 0.5 ? 'r' : 'l', scale: rand(0.6, 1), seconds, bubble: Math.random() < 0.55 });
      timer = setTimeout(() => { setFlight(null); timer = setTimeout(launch, rand(5, 8) * 1000); }, seconds * 1000);
    };
    timer = setTimeout(launch, 1500);
    return () => clearTimeout(timer);
  }, [off]);

  return (
    <>
      {!off && flight && (
        <div key={flight.id} aria-hidden="true" data-testid="santa-sleigh"
          className={`woodmo-santa pointer-events-none fixed left-0 z-10 hidden motion-safe:block ${flight.dir === 'r' ? 'woodmo-santa-r' : 'woodmo-santa-l'}`}
          style={{ top: `${flight.top}vh`, animationDuration: `${flight.seconds}s` }}>
          <div style={{ transform: `scale(${flight.scale})`, transformOrigin: 'left top' }}>
            <div className="woodmo-santa-bob relative">
              {flight.bubble && (
                <div className="woodmo-santa-bubble absolute -top-[3.9rem] whitespace-nowrap rounded-2xl bg-white px-3.5 py-1.5 text-center text-[15px] font-extrabold leading-tight text-red-700 shadow-md"
                  style={{ [flight.dir === 'r' ? 'left' : 'right']: 60, animationDuration: `${flight.seconds}s` }}>
                  Merry<br />Christmas! 🎄
                  <span className="absolute -bottom-1.5 h-3 w-3 rotate-45 bg-white" style={{ [flight.dir === 'r' ? 'left' : 'right']: 22 }} />
                </div>
              )}
              <svg width="300" height="96" viewBox="0 0 300 96" role="presentation" style={{ transform: flight.dir === 'l' ? 'scaleX(-1)' : undefined }}>
                <defs>
                  <linearGradient id="wmDeer" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a8723f" /><stop offset="1" stopColor="#7d4f2a" /></linearGradient>
                  <linearGradient id="wmSleigh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d9303a" /><stop offset="1" stopColor="#9c1822" /></linearGradient>
                </defs>
                <Reindeer x={246} lead /><Reindeer x={192} /><Reindeer x={138} />
                <Sleigh />
              </svg>
            </div>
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
