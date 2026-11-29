import { Wine } from 'lucide-react';

/** Gemeinsamer SCHUSS-Knopf (Handykasse und Hauptkasse): blau, 3D-Look wie die übrigen gx-Knöpfe. Öffnet nur die Schussauswahl. */
export function ShotButton({ onClick, label, size = 'sm' }: { onClick: () => void; label: string; size?: 'sm' | 'md' }) {
  const box = size === 'md' ? 'min-h-10 gap-1.5 px-3 text-sm' : 'min-h-9 gap-1 px-2 text-xs';
  return (
    <button type="button" onClick={onClick} aria-label={label}
      className={`gx-btn gx-btn-shot flex items-center rounded-lg font-bold ${box}`}>
      <Wine className={size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5'} /> Schuss
    </button>
  );
}
