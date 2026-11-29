/**
 * 29.11.: Web-Sperre mit Zeitlimit. Hält ein anderes (hängendes) WOODMO-Fenster eine Sperre fest, würde jede Cloud-Anfrage
 * dieses Fensters endlos auf die Sperre warten (Update-Dialog „Wird geprüft …“ blieb stehen, es ging keine Anfrage raus).
 * Nach dem Zeitlimit läuft die Arbeit ohne Sperre weiter; die Cloud-Schreibvorgänge sind idempotent.
 */
export async function withLockTimeout<R>(name: string, ms: number, fn: () => Promise<R>): Promise<R> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return fn();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  let started = false;
  try {
    return await locks.request(name, { signal: controller.signal }, async () => {
      started = true;
      clearTimeout(timer);
      return fn();
    });
  } catch (error) {
    if (!started && error instanceof DOMException && error.name === 'AbortError') return fn();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
