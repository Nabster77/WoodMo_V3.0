// Graphit-Design fuer alle WOODMO-Berichte (A4). Wird in Vorschau, PDF und Druck
// identisch verwendet. Es aendert nur Optik, nie Werte oder Berechnungen.
import { escapeHtml } from './escapeHtml';

export const GRAPHIT = { ink: '#111827', text: '#1f2937', mute: '#6b7280', line: '#d1d5db', soft: '#f3f4f6', paper: '#ffffff' } as const;

/** Wird NACH dem jeweiligen Basis-CSS eingefuegt und ueberschreibt Farben/Typografie. */
export const GRAPHIT_CSS = `
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color:${GRAPHIT.text}; }
  .gh-top { display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; }
  .gh-brand { font-weight:800; font-size:20px; letter-spacing:.22em; color:${GRAPHIT.ink}; }
  .gh-pill { display:inline-block; border:1.5px solid ${GRAPHIT.ink}; border-radius:999px; padding:3px 12px; font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:${GRAPHIT.ink}; }
  .gh-pill.dark { background:${GRAPHIT.ink}; color:#fff; }
  .gh-title { display:flex; justify-content:space-between; align-items:flex-end; gap:16px; border-top:3px solid ${GRAPHIT.ink}; padding-top:12px; margin-bottom:14px; }
  .gh-kicker { font-size:11px; font-weight:700; letter-spacing:.14em; text-transform:uppercase; color:${GRAPHIT.mute}; margin-bottom:4px; }
  .gh-h1 { font-size:26px; font-weight:800; color:${GRAPHIT.ink}; line-height:1.15; margin:0; text-align:left; }
  .gh-sub { font-size:13px; color:${GRAPHIT.text}; margin-top:3px; font-weight:600; }
  .gh-meta { text-align:right; font-size:11.5px; line-height:1.55; color:${GRAPHIT.text}; }
  .gh-meta b { color:${GRAPHIT.ink}; }
  h1 { color:${GRAPHIT.ink} !important; }
  h2 { color:${GRAPHIT.ink} !important; font-size:12px !important; letter-spacing:.12em; text-transform:uppercase; border-bottom:1.5px solid ${GRAPHIT.ink} !important; padding-bottom:4px; }
  caption, .table-title-row th { color:${GRAPHIT.ink} !important; border-bottom:1.5px solid ${GRAPHIT.ink} !important; }
  th { background:${GRAPHIT.soft}; color:${GRAPHIT.text} !important; border-bottom:1.5px solid ${GRAPHIT.ink} !important; letter-spacing:.04em; }
  td { border-bottom:1px solid ${GRAPHIT.line} !important; }
  tr:nth-child(even) { background:#fafafa; }
  .summary-card, .tax-card, .box, .staff-totals, .cash-session-period { background:${GRAPHIT.paper}; border:1px solid ${GRAPHIT.line} !important; border-radius:6px; }
  .summary-grid .summary-card:first-child { background:${GRAPHIT.ink}; border-color:${GRAPHIT.ink} !important; }
  .summary-grid .summary-card:first-child .label, .summary-grid .summary-card:first-child .value { color:#fff !important; }
  .summary-card .label { color:${GRAPHIT.mute}; }
  .summary-card .value, .summary-card.accent .value, .summary-card.pfand .value, .summary-card.count .value { color:${GRAPHIT.ink}; }
  .sales { background:${GRAPHIT.soft} !important; border-color:${GRAPHIT.line} !important; } .sales h2 { color:${GRAPHIT.ink} !important; border-color:${GRAPHIT.ink} !important; }
  .compare-table th { background:${GRAPHIT.ink}; color:#fff !important; }
  .loc-section { border:1px solid ${GRAPHIT.line}; border-radius:6px; }
  .loc-header { background:${GRAPHIT.ink} !important; }
  .loc-header .loc-title::before { content:''; display:inline-block; width:10px; height:10px; border-radius:50%; background:var(--loc-accent,#9ca3af); margin-right:8px; }
  .loc-header.combined-header { background:${GRAPHIT.ink} !important; }
  .final { background:${GRAPHIT.ink} !important; color:#fff !important; } .draft { background:#fff !important; color:${GRAPHIT.ink} !important; border:1.5px dashed ${GRAPHIT.ink}; }
  .footer { color:${GRAPHIT.mute}; border-top:1px solid ${GRAPHIT.line}; }
  .negative { color:${GRAPHIT.ink} !important; text-decoration:none; }
`;

export interface GraphitHeaderInput {
  kicker: string;            // z. B. "Tagesabschluss · Z-Bericht"
  title: string;             // z. B. Belegnummer oder Berichtstitel
  subtitle?: string;         // Zeitraum / Standort
  location?: string;
  statusLabel?: string;      // z. B. "Endgültig abgeschlossen"
  statusDark?: boolean;
  metaLines?: Array<[string, string]>; // Label, Wert
}

export function graphitHeaderHtml(h: GraphitHeaderInput): string {
  const meta = (h.metaLines ?? []).filter(([, v]) => v).map(([l, v]) => `<div>${escapeHtml(l)}: <b>${escapeHtml(v)}</b></div>`).join('');
  return `<div class="gh-top"><div class="gh-brand">WOODMO</div>${h.location ? `<span class="gh-pill">${escapeHtml(h.location)}</span>` : ''}</div>
  <div class="gh-title"><div>
    <div class="gh-kicker">${escapeHtml(h.kicker)}${h.statusLabel ? ` &nbsp; <span class="gh-pill${h.statusDark ? ' dark' : ''}">${escapeHtml(h.statusLabel)}</span>` : ''}</div>
    <h1 class="gh-h1">${escapeHtml(h.title)}</h1>
    ${h.subtitle ? `<div class="gh-sub">${escapeHtml(h.subtitle)}</div>` : ''}
  </div><div class="gh-meta">${meta}</div></div>`;
}
