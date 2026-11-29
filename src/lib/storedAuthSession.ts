/**
 * 29.11.: Gespeicherte Cloud-Anmeldung dieses Geräts (Supabase legt sie im localStorage ab).
 * Liefert getSession() bei kurzem Netzausfall/Neustart "keine Sitzung", obwohl die Anmeldung noch gespeichert ist
 * (Aktualisierung des Zugangs gerade nicht möglich), darf die Kasse nicht das Cloud-Anmeldefenster zeigen:
 * Mitarbeiter kennen das Cloud-Passwort nicht. Das Fenster kommt nur, wenn wirklich keine Anmeldung mehr gespeichert ist
 * (Supabase löscht sie selbst, wenn der Server den Zugang endgültig ablehnt).
 */
export interface StoredAuthUser { id: string; email: string }

export function readStoredAuthUser(storage: Pick<Storage, 'length' | 'key' | 'getItem'> = localStorage): StoredAuthUser | null {
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !/^sb-.+-auth-token$/.test(key)) continue;
      const parsed = JSON.parse(storage.getItem(key) ?? 'null') as { refresh_token?: unknown; user?: { id?: unknown; email?: unknown } } | null;
      const user = parsed?.user;
      if (parsed && typeof parsed.refresh_token === 'string' && parsed.refresh_token && typeof user?.id === 'string' && typeof user.email === 'string') {
        return { id: user.id, email: user.email };
      }
    }
  } catch { /* kein Zugriff: wie keine Anmeldung */ }
  return null;
}
