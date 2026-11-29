import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Loader2, RefreshCw, X } from 'lucide-react';
import type { SyncResult } from '@/hooks/useCloudSync';
import { useSyncProgress, syncProgressText } from '@/hooks/useSyncProgress';

type Status = 'syncing' | 'success' | 'error';

interface Props {
  syncNow: () => Promise<SyncResult>;
  onRecoverCashConflict?: () => Promise<string>;
  onClose: () => void;
}

export function SyncDialog({ syncNow, onRecoverCashConflict, onClose }: Props) {
  const [status, setStatus] = useState<Status>('syncing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(3);
  const progress = useSyncProgress(status === 'syncing');

  function applyResult(result: SyncResult) {
    setStatus(result.ok ? 'success' : 'error');
    setErrorMessage(result.error ?? null);
  }

  useEffect(() => {
    let cancelled = false;
    syncNow()
      .then((result) => {
        if (!cancelled) applyResult(result);
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error');
          setErrorMessage('Unbekannter Fehler bei der Synchronisierung.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [syncNow]);

  // 28.11.: Nach erfolgreichem Abgleich zählt das Fenster 3 Sekunden herunter und schließt selbst; OK oder Tippen daneben schließt sofort.
  useEffect(() => {
    if (status !== 'success') return;
    setSecondsLeft(3);
    const id = window.setInterval(() => setSecondsLeft((s) => s - 1), 1000);
    return () => window.clearInterval(id);
  }, [status]);
  useEffect(() => {
    if (status === 'success' && secondsLeft <= 0) onClose();
  }, [status, secondsLeft, onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-end bg-black/30 p-4 pt-16" onClick={onClose}>
      <div
        className="w-full max-w-xs rounded-2xl border border-gray-200 bg-white p-4 shadow-2xl dark:border-gray-700 dark:bg-gray-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Synchronisierung</h3>
          <button
            onClick={onClose}
            aria-label="Schließen"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {status === 'syncing' && (
          <div className="flex items-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-gray-600 dark:text-gray-300">Synchronisiere Daten…</p>
              <p className="text-xs tabular-nums text-gray-500 dark:text-gray-400">{syncProgressText(progress)} Bitte warten, die App arbeitet.</p>
            </div>
          </div>
        )}

        {status === 'success' && (
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600 dark:text-green-400" />
            <p className="min-w-0 flex-1 text-sm font-medium text-gray-700 dark:text-gray-200">Erfolgreich synchronisiert.</p>
            <button type="button" autoFocus onClick={onClose}
              className="shrink-0 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-green-700 active:scale-95">
              OK <span className="tabular-nums opacity-90">({Math.max(secondsLeft, 0)})</span>
            </button>
          </div>
        )}

        {status === 'error' && (
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-200">Fehler – erneuter Versuch</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Die Daten bleiben auf diesem Gerät gespeichert und werden automatisch erneut hochgeladen.</p>
                {errorMessage && <p className="break-words text-xs text-red-600 dark:text-red-400">Fehlermeldung: {errorMessage}</p>}
              </div>
            </div>
            {onRecoverCashConflict && errorMessage?.includes('Kassenkonflikt in') && (
              <button
                type="button"
                disabled={recovering}
                onClick={() => {
                  if (recovering) return;
                  setRecovering(true);
                  onRecoverCashConflict()
                    .then((message) => { setStatus('error'); setErrorMessage(message); })
                    .catch((error) => {
                      setStatus('error');
                      setErrorMessage(error instanceof Error ? error.message : 'Kassenübernahme fehlgeschlagen.');
                    })
                    .finally(() => setRecovering(false));
                }}
                className="w-full rounded-xl border border-amber-500 p-2 text-sm font-bold text-amber-800 dark:text-amber-200 disabled:opacity-50"
              >
                {recovering ? 'Kassenkonflikt wird geprüft …' : 'Doppelte Kassenöffnung sicher prüfen'}
              </button>
            )}
            <button
              onClick={() => {
                setStatus('syncing');
                setErrorMessage(null);
                syncNow()
                  .then(applyResult)
                  .catch(() => {
                    setStatus('error');
                    setErrorMessage('Unbekannter Fehler bei der Synchronisierung.');
                  });
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 active:scale-95"
            >
              <RefreshCw className="h-4 w-4" /> Erneut versuchen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
