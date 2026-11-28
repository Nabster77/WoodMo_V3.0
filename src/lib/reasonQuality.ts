/**
 * Begründungen für Storno, Ausgabe und Anfangsbestand-Korrektur müssen für
 * eine Kassenprüfung nachvollziehbar sein. Im Live-Journal standen Gründe wie
 * „Hhh“, „Jjj“ oder „Test“ – das wird jetzt abgewiesen.
 */
export const MIN_REASON_LENGTH = 5;

const PLACEHOLDER_WORDS = new Set(['test', 'testen', 'asdf', 'xxx', 'abc', 'egal', 'keine', 'nix', 'grund']);

export function reasonProblem(raw: string): string | null {
  const reason = raw.trim();
  if (!reason) return 'Bitte einen Grund eingeben.';
  if (reason.length < MIN_REASON_LENGTH) return `Der Grund muss mindestens ${MIN_REASON_LENGTH} Zeichen lang sein.`;
  const letters = reason.toLowerCase().replace(/[^a-zäöüß]/g, '');
  if (new Set(letters).size < 3) return 'Bitte einen verständlichen Grund eingeben (nicht nur Tastenanschläge).';
  if (PLACEHOLDER_WORDS.has(reason.toLowerCase().replace(/[^a-zäöüß]/g, ''))) {
    return 'Bitte den echten Grund eingeben (z. B. „Falscher Artikel gebucht“).';
  }
  return null;
}

export function isMeaningfulReason(raw: string): boolean {
  return reasonProblem(raw) === null;
}

/** Schnellauswahl für Bargeld-Einlagen: ein Tipp, trotzdem nachvollziehbar. */
export const DEPOSIT_REASONS = ['Wechselgeld', 'Privateinlage', 'Von der Bank', 'Aus Tresor', 'Andere Kasse'] as const;
