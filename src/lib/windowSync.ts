/** 29.11.: Vor einem Update werden andere WOODMO-Fenster/Tabs dieses Geräts (Kasse, Handy-Ansicht, Übersicht) automatisch beendet,
 * damit der Browser die neue Version sauber aktivieren kann. Ein Fenster mit angemeldetem Mitarbeiter meldet „beschäftigt“ und bleibt:
 * dann wartet das Update mit klarer Meldung (kein Datenverlust, keine stille Unterbrechung). Die lokale Warteschlange bleibt unberührt. */
const CHANNEL = 'woodmo-update-windows-v1';
const myId = Math.random().toString(36).slice(2);

type Message = { t: 'close'; from: string } | { t: 'busy'; to: string };

function openChannel(): BroadcastChannel | null {
  try { return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL); } catch { return null; }
}

/** Bittet alle anderen Fenster, sich zu beenden. Liefert busy=true, wenn ein Fenster noch angemeldet ist (es bleibt dann offen). */
export function closeOtherWindows(waitMs = 1500): Promise<{ busy: boolean }> {
  const channel = openChannel();
  if (!channel) return Promise.resolve({ busy: false });
  return new Promise((resolve) => {
    let busy = false;
    channel.onmessage = (event: MessageEvent<Message>) => {
      if (event.data?.t === 'busy' && event.data.to === myId) busy = true;
    };
    channel.postMessage({ t: 'close', from: myId } satisfies Message);
    setTimeout(() => { channel.close(); resolve({ busy }); }, waitMs);
  });
}

/** Hört auf die Bitte eines anderen Fensters. isBusy(from, me) = hier ist noch jemand angemeldet oder hier läuft selbst ein Update.
 * Starten zwei Fenster gleichzeitig ein Update, gewinnt das mit der kleineren Fenster-ID (nur dieses antwortet „beschäftigt“), das andere weicht. */
export function listenForWindowClose(isBusy: (from: string, me: string) => boolean, onClose: () => void): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;
  channel.onmessage = (event: MessageEvent<Message>) => {
    const data = event.data;
    if (data?.t !== 'close' || data.from === myId) return;
    if (isBusy(data.from, myId)) channel.postMessage({ t: 'busy', to: data.from } satisfies Message);
    else onClose();
  };
  return () => channel.close();
}
