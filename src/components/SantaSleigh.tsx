import { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';

export const SANTA_OFF_KEY = 'woodmo_santa_off';

function readOff(): boolean {
  try { return localStorage.getItem(SANTA_OFF_KEY) === '1'; } catch { return false; }
}

interface Flight { id: number; top: number; dir: 'r' | 'l'; scale: number; seconds: number; bubble: boolean }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function Reindeer({ x, y, lead, delay }: { x: number; y: number; lead?: boolean; delay: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="woodmo-santa-leap" style={{ animationDelay: `${delay}s` }}>
        {/* far legs */}
        <g stroke="#6e4725" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M10 24 L0 30 L-6 26" /><path d="M30 24 L39 29 L46 24" />
        </g>
        <path d="M2 17 C-3 13 -5 19 1 21Z" fill="#f3e6d0" />
        <ellipse cx="20" cy="19" rx="17" ry="9" fill="url(#wmDeer)" />
        <ellipse cx="21" cy="24" rx="11" ry="3.6" fill="#e8c9a0" opacity="0.85" />
        {/* near legs */}
        <g stroke="#8a5a33" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M14 25 L6 34 L-1 31" /><path d="M27 25 L34 33 L42 30" />
        </g>
        <g fill="#2b1a0c"><ellipse cx="-2" cy="31.5" rx="2.6" ry="1.8" /><ellipse cx="43" cy="30.4" rx="2.6" ry="1.8" /></g>
        {/* neck, chest, head */}
        <path d="M30 15 C34 11 37 7 39 2" stroke="#8a5a33" strokeWidth="8.5" strokeLinecap="round" fill="none" />
        <path d="M33 16 C37 13 39 9 40.5 5" stroke="#f3d9b5" strokeWidth="3.6" strokeLinecap="round" fill="none" />
        <ellipse cx="44" cy="0" rx="7" ry="4.8" fill="#9a6a3d" transform="rotate(10 44 0)" />
        <ellipse cx="49.5" cy="2.4" rx="4" ry="3" fill="#c79a66" />
        <circle cx="52.4" cy="1.9" r="1.9" fill={lead ? '#e5252a' : '#2b1a0c'} />
        {lead && <circle cx="52.4" cy="1.9" r="3.8" fill="#ff5a5a" opacity="0.28" />}
        <circle cx="46" cy="-1.6" r="1.1" fill="#111" /><circle cx="46.3" cy="-1.9" r="0.35" fill="#fff" />
        <ellipse cx="40" cy="-4.5" rx="3" ry="1.5" fill="#e8b78a" transform="rotate(-38 40 -4.5)" />
        {/* antlers */}
        <g stroke="#dba66a" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M43 -4 L39 -14 M39 -14 L33 -18 M40.5 -9 L35 -9 M39 -14 L40 -21 M41 -8 L46 -13" />
          <path d="M46 -4 L46.5 -12 M46.5 -12 L51 -16 M46.3 -9 L50 -8" opacity="0.8" />
        </g>
        {/* harness */}
        <path d="M28 12 C32 16 33 21 31 27" stroke="#e8453a" strokeWidth="2.8" fill="none" strokeLinecap="round" />
        <circle cx="30.4" cy="14" r="1.1" fill="#ffd75e" /><circle cx="31.8" cy="19" r="1.1" fill="#ffd75e" /><circle cx="31" cy="25" r="1.1" fill="#ffd75e" />
        <circle cx="31" cy="28.5" r="2.2" fill="#e5b93c" />
      </g>
    </g>
  );
}

function Sleigh() {
  return (
    <g>
      {/* runners with scrolls */}
      <path d="M12 80 C40 92 88 90 106 70 C112 62 106 56 100 60 C97 63 100 66 103 65" stroke="#f0b92c" strokeWidth="3.6" fill="none" strokeLinecap="round" />
      <path d="M18 78 C8 80 4 74 9 70 C13 68 16 71 14 73" stroke="#f0b92c" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      <path d="M34 78 V86 M76 77 V87" stroke="#c98d1b" strokeWidth="2.6" strokeLinecap="round" />
      {/* body */}
      <path d="M12 50 C16 68 30 76 50 76 L82 76 C95 70 102 58 103 44 C100 40 96 40 92 44 C70 58 36 58 12 50Z" fill="url(#wmSleigh)" />
      <path d="M12 50 C36 60 70 60 92 44" stroke="#f0b92c" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      <path d="M16 60 C40 68 74 68 96 52" stroke="#f08a3a" strokeWidth="1.2" fill="none" />
      {/* front scroll + back curl */}
      <path d="M92 44 C100 34 112 38 108 46 C106 50 100 48 102 44" stroke="#f0b92c" strokeWidth="3.4" fill="none" strokeLinecap="round" />
      <path d="M12 50 C2 48 2 36 12 36 C18 36 18 42 14 42" stroke="#f0b92c" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      {/* gifts */}
      <rect x="18" y="36" width="11" height="11" rx="1.4" fill="#2f7d4f" /><path d="M23.5 36 V47 M18 41.5 H29" stroke="#ffd75e" strokeWidth="1.4" />
      <rect x="30" y="40" width="10" height="10" rx="1.4" fill="#3a6ea5" /><path d="M35 40 V50 M30 45 H40" stroke="#fff" strokeWidth="1.3" />
      {/* santa */}
      <path d="M52 54 C48 42 58 32 70 34 C80 36 84 46 80 56Z" fill="#d9302a" />
      <path d="M52 54 C58 58 74 58 80 56 L80 50 C72 53 60 53 52 50Z" fill="#fff" opacity="0.95" />
      <path d="M54 47 H80" stroke="#2a1a12" strokeWidth="3.4" /><rect x="64" y="44.8" width="6" height="4.8" rx="0.8" fill="#f0b92c" />
      <path d="M72 38 C80 38 88 36 94 34" stroke="#d9302a" strokeWidth="6" strokeLinecap="round" fill="none" />
      <circle cx="96" cy="33.5" r="3.6" fill="#f6efe2" />
      <circle cx="69" cy="22" r="9.5" fill="#f4c9a4" />
      <circle cx="75" cy="25" r="2.3" fill="#ee8c82" /><circle cx="75.5" cy="19.5" r="1.1" fill="#2a1a12" /><ellipse cx="78" cy="26" rx="1.6" ry="1.3" fill="#b3202a" />
      <path d="M59 24 C56 38 72 44 80 30 C84 24 80 26 77 28 C74 32 66 31 63 26Z" fill="#fff" />
      <path d="M59 17 C58 5 74 2 80 14 L90 4 C92 14 84 24 78 20Z" fill="#e0352a" />
      <path d="M58 18 C66 22 76 22 80 17" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" />
      <circle cx="91" cy="4" r="3.6" fill="#fff" />
      {/* reins */}
      <path d="M99 34 C118 32 126 36 138 40 M170 38 C190 33 200 34 214 38 M228 38 C250 33 262 34 276 38" stroke="#f0b92c" strokeWidth="1.3" fill="none" />
    </g>
  );
}

const TRAIL: Array<[number, number, number]> = [
  [4, 76, 3.6], [-2, 70, 2.4], [2, 82, 3], [-6, 74, 4], [0, 66, 2.2], [-4, 80, 2.8], [3, 72, 3.4], [-8, 68, 2.6],
  [-1, 78, 4.2], [2, 64, 2], [-5, 84, 2.6], [1, 74, 3], [-3, 70, 3.8], [4, 80, 2.2],
];

function Trail() {
  return (
    <g>
      {TRAIL.map(([x, y, r], i) => (
        <g key={i} className="woodmo-santa-star" style={{ animationDelay: `${-(i * 2.1) / TRAIL.length}s` }}>
          {i % 3 === 1
            ? <circle cx={x} cy={y} r={r * 0.55} fill="#fff3c4" />
            : <path transform={`translate(${x} ${y}) scale(${r / 3.4})`} d="M0 -4 L1.2 -1.2 L4 -1 L1.9 0.8 L2.6 3.8 L0 2.2 L-2.6 3.8 L-1.9 0.8 L-4 -1 L-1.2 -1.2Z" fill={i % 2 ? '#ffd75e' : '#fff0a8'} />}
        </g>
      ))}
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
      const seconds = rand(11, 15);
      setFlight({ id: ++n, top: rand(4, 72), dir: Math.random() < 0.5 ? 'r' : 'l', scale: rand(0.6, 1), seconds, bubble: Math.random() < 0.6 });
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
              <svg width="475" height="124" viewBox="-160 -24 475 124" role="presentation" style={{ transform: flight.dir === 'l' ? 'scaleX(-1)' : undefined }}>
                <defs>
                  <linearGradient id="wmDeer" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a8723f" /><stop offset="1" stopColor="#7d4f2a" /></linearGradient>
                  <linearGradient id="wmSleigh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d9303a" /><stop offset="1" stopColor="#9c1822" /></linearGradient>
                </defs>
                <Trail />
                <Reindeer x={246} y={6} lead delay={0} /><Reindeer x={190} y={14} delay={-0.3} /><Reindeer x={134} y={22} delay={-0.6} />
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
