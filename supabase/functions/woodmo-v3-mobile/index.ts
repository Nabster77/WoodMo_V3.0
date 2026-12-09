/**
 * WOODMO V3: Handy-Modus (27.11.2026).
 * - pfand: Tablet erzeugt einen kurzen Kopplungscode für die offene Kasse; das Handy bucht damit Pfand-Retouren (Retoure-Modus)
 *   und, seit 28.11., Verkäufe (Handykasse: catalog_get, sale_book; Berechnung in checkout.ts).
 * - admin: Administrator meldet sich mit persönlichem Passwort an und sieht offene Kassen nur lesend.
 * Clients haben keinen Zugriff auf die Kopplungstabellen; alle Prüfungen laufen hier mit der Service-Rolle.
 */
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.57.4';
import { verifyExistingStaffPassword } from './passwordProof.ts';
import { buildSaleTransactions, resolveLines, soldAtLocation, shotPriceForLocation, type CatalogProduct, type Loc, type SaleLine, type ShotOpt } from './checkout.ts';

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const LOCATIONS = ['Friedrichshafen', 'Bregenz'];
const CODE_MINUTES = 3;
const PFAND_HOURS = 10;
/** Ohne Lebenszeichen der Kassen-App (geschlossen) endet die Kopplung (Rückfall, falls das Schließen nicht gemeldet werden konnte). */
const TABLET_SILENCE_MIN = 10;
/** Handy meldet sich alle 20 s; ohne Meldung (Browser geschlossen) zählt die Kopplung am Tablet nicht mehr. */
const PHONE_SILENCE_MS = 120_000;
const phoneAlive = (row: Record<string, unknown>) => !row.phone_seen_at || Date.now() - new Date(String(row.phone_seen_at)).getTime() < PHONE_SILENCE_MS;
const ADMIN_MINUTES = 30;
const MAX_FAILS = 8;
const FAIL_WINDOW_MIN = 10;
const PFAND_RETURN_RATE: Record<string, number> = { Friedrichshafen: 19, Bregenz: 20 };

const SHOT_CATEGORY_ID = 'cat-system-schuss';
/** Artikelkatalog der Cloud (Kategorien, Artikel, Schüsse) für die Handykasse. */
async function loadCatalog(db: SupabaseClient) {
  const rows: Array<{ kind: string; id: string; data: unknown }> = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from('pos_catalog_items').select('kind,id,data').eq('deleted', false).order('kind').order('id').range(offset, offset + 499);
    if (error) throw new Error('Katalog nicht lesbar.');
    rows.push(...(data ?? []));
    if ((data ?? []).length < 500) break;
  }
  const products = new Map<string, CatalogProduct>();
  const categories: Array<{ id: string; name: string; sortOrder: number }> = [];
  let shots: ShotOpt[] = [];
  for (const row of rows) {
    const d = row.data as Record<string, unknown>;
    if (row.kind === 'product' && d && typeof d.id === 'string') products.set(d.id, d as unknown as CatalogProduct);
    else if (row.kind === 'category' && d && typeof d.id === 'string' && d.id !== SHOT_CATEGORY_ID) categories.push({ id: d.id, name: String(d.name ?? ''), sortOrder: Number(d.sortOrder ?? 0) });
    else if (row.kind === 'setting' && row.id === 'schuss-options' && Array.isArray(row.data)) shots = (row.data as ShotOpt[]).filter(s => s && typeof s.id === 'string' && s.id !== 'none');
  }
  categories.sort((a, b) => a.sortOrder - b.sortOrder);
  return { products, categories, shots };
}

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' } });
}
function namedKey(name: string, fallback: string): string {
  const raw = Deno.env.get(name);
  if (raw) {
    try {
      const keys = JSON.parse(raw) as Record<string, string>;
      if (typeof keys.default === 'string' && keys.default) return keys.default;
    } catch { /* No usable key. */ }
  }
  return Deno.env.get(fallback) ?? '';
}
const round2 = (v: number) => Math.round(v * 100) / 100;
/** 29.11.: Tagesgrenzen (Europa/Berlin) für die Kalenderauswahl der Mobilen Kassenübersicht. */
function berlinOffsetMs(ts: number): number {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).formatToParts(new Date(ts)).find(p => p.type === 'timeZoneName')?.value ?? 'GMT+01:00';
  const m = /GMT([+-])(\d{1,2}):?(\d{2})?/.exec(part);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) * 60_000 : 3_600_000;
}
function berlinDayRange(date: string): { start: number; end: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const utc = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(utc)) return null;
  const start = utc - berlinOffsetMs(utc - 7_200_000);
  const next = utc + 86_400_000;
  return { start, end: next - berlinOffsetMs(next - 7_200_000) - 1 };
}
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}
async function sha(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
function isOpen(data: Record<string, unknown> | null | undefined): boolean {
  if (!data) return false;
  return data.closed !== true && data.discarded !== true && !data.closedAt && !data.dailyCloseFinalizedAt && !data.dailyCloseSnapshot;
}
function clientKey(request: Request): string {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}
async function tooManyFails(db: SupabaseClient, key: string): Promise<boolean> {
  const since = new Date(Date.now() - FAIL_WINDOW_MIN * 60_000).toISOString();
  const { count } = await db.from('pos_mobile_attempts').select('id', { count: 'exact', head: true }).eq('key', key).gte('at', since);
  return (count ?? 0) >= MAX_FAILS;
}
async function recordFail(db: SupabaseClient, key: string): Promise<void> {
  await db.from('pos_mobile_attempts').insert({ key });
}
async function currentGeneration(db: SupabaseClient): Promise<number> {
  const { data } = await db.from('pos_booking_resets').select('id').order('id', { ascending: false }).limit(1).maybeSingle();
  return data ? Number(data.id) : 0;
}
async function loadSession(db: SupabaseClient, id: string) {
  const { data } = await db.from('pos_cash_sessions').select('id, location, data, booking_generation').eq('id', id).maybeSingle();
  return data as { id: string; location: string; data: Record<string, unknown>; booking_generation: number } | null;
}
/** 29.11.: Testmodus der Kasse. Kopplung mit session_id 'TEST:…' gehört zu keiner Cloud-Kasse; das Handy rechnet und zeigt alles, bucht aber NIE. */
const TEST_PREFIX = 'TEST:';
const isTestId = (id: unknown): boolean => typeof id === 'string' && id.startsWith(TEST_PREFIX);
async function sessionOrTest(db: SupabaseClient, id: string, location: string) {
  if (isTestId(id)) return { id, location, data: {} as Record<string, unknown>, booking_generation: 0 };
  return loadSession(db, id);
}
async function revokePairing(db: SupabaseClient, id: unknown): Promise<void> {
  if (typeof id === 'string') await db.from('pos_mobile_pairings').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null);
}
async function pairingByToken(db: SupabaseClient, token: unknown, kind: 'pfand' | 'admin') {
  if (typeof token !== 'string' || token.length !== 64) return null;
  const { data } = await db.from('pos_mobile_pairings').select('*').eq('token_hash', await sha(token)).eq('kind', kind).maybeSingle();
  if (!data || data.revoked_at || new Date(data.expires_at).getTime() < Date.now()) return null;
  if (kind === 'pfand' && !data.claimed_at) return null;
  if (kind === 'pfand' && data.tablet_seen_at && Date.now() - new Date(data.tablet_seen_at).getTime() > TABLET_SILENCE_MIN * 60_000) {
    await revokePairing(db, data.id); // Kassen-App seit längerem nicht mehr aktiv: Kopplung endgültig beenden
    return null;
  }
  return data as Record<string, unknown>;
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
  if (request.method !== 'POST') return reply(405, { error: 'Nur POST erlaubt.' });
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const publishableKey = namedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
  const serviceKey = namedKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !publishableKey || !serviceKey) return reply(503, { error: 'Handy-Dienst nicht eingerichtet.' });
  let payload: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 16384) return reply(413, { error: 'Anfrage zu groß.' });
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'Ungültige Anfrage.' });
    payload = body as Record<string, unknown>;
  } catch { return reply(400, { error: 'Ungültige Anfrage.' }); }
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const action = payload.action;

  // ---- Aktionen des Kassentablets: nur mit dem Cloud-Konto der Kasse ----
  if (action === 'pair_create' || action === 'pair_revoke' || action === 'pair_list' || action === 'pair_heartbeat') {
    const jwt = /^Bearer (.+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (!jwt || jwt.startsWith('sb_')) return reply(401, { error: 'Cloud-Anmeldung der Kasse erforderlich.' });
    const account = createClient(url, publishableKey, { global: { headers: { Authorization: 'Bearer ' + jwt } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: login } = await account.auth.getUser(jwt);
    if (!login?.user || login.user.email?.toLowerCase() !== 'admin@kasse.local') return reply(403, { error: 'Cloud-Konto nicht berechtigt.' });
    const sessionId = payload.session_id;
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128) return reply(400, { error: 'Kassensitzung fehlt.' });
    if (action === 'pair_revoke') {
      let revoke = db.from('pos_mobile_pairings').update({ revoked_at: new Date().toISOString() }).eq('session_id', sessionId).eq('kind', 'pfand').is('revoked_at', null);
      if (typeof payload.pairing_id === 'string' && payload.pairing_id) revoke = revoke.eq('id', payload.pairing_id); // einzelnes Handy trennen
      await revoke;
      return reply(200, { ok: true });
    }
    if (action === 'pair_heartbeat') {
      const open = await sessionOrTest(db, sessionId, '');
      if (!open || !isOpen(open.data)) {
        await db.from('pos_mobile_pairings').update({ revoked_at: new Date().toISOString() }).eq('session_id', sessionId).eq('kind', 'pfand').is('revoked_at', null);
        return reply(200, { active: 0 });
      }
      const { data } = await db.from('pos_mobile_pairings').update({ tablet_seen_at: new Date().toISOString() })
        .eq('session_id', sessionId).eq('kind', 'pfand').is('revoked_at', null).not('claimed_at', 'is', null)
        .gt('expires_at', new Date().toISOString()).select('id, phone_seen_at, last_used_at');
      // 29.11.: Letzte echte Bedienung am Handy (Antippen, Buchung) – das Tablet zählt sie für die Inaktivitäts-Prüfung mit.
      const phoneActiveAt = (data ?? []).reduce((max, row) => Math.max(max, row.last_used_at ? Date.parse(String(row.last_used_at)) || 0 : 0), 0);
      // total: alle noch gültigen Kopplungen; active: davon Handys mit aktueller Meldung (Rest = Verbindung abgebrochen, Handy meldet sich wieder).
      return reply(200, { active: (data ?? []).filter(phoneAlive).length, total: (data ?? []).length, phone_active_at: phoneActiveAt || null });
    }
    if (action === 'pair_list') {
      const open = await sessionOrTest(db, sessionId, '');
      if (!open || !isOpen(open.data)) {
        await db.from('pos_mobile_pairings').update({ revoked_at: new Date().toISOString() }).eq('session_id', sessionId).eq('kind', 'pfand').is('revoked_at', null);
        return reply(200, { pairings: [] });
      }
      const { data } = await db.from('pos_mobile_pairings').select('id, staff_name, claimed_at, last_used_at, code_expires_at, tablet_seen_at, phone_seen_at')
        .eq('session_id', sessionId).eq('kind', 'pfand').is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('claimed_at', { ascending: true });
      const active = (data ?? []).filter(row => row.claimed_at
        ? phoneAlive(row) && !(row.tablet_seen_at && Date.now() - new Date(row.tablet_seen_at).getTime() > TABLET_SILENCE_MIN * 60_000)
        : new Date(row.code_expires_at).getTime() > Date.now());
      return reply(200, { pairings: active });
    }
    const session = await sessionOrTest(db, sessionId, String(payload.location ?? ''));
    if (!session || !isOpen(session.data)) return reply(409, { error: 'Diese Kasse ist in der Cloud nicht offen. Bitte zuerst abgleichen.' });
    if (session.location !== payload.location || !LOCATIONS.includes(session.location)) return reply(409, { error: 'Standort passt nicht zur Kasse.' });
    const pfandAmount = Number(payload.pfand_amount);
    if (!Number.isFinite(pfandAmount) || pfandAmount <= 0 || pfandAmount > 50) return reply(400, { error: 'Pfandbetrag ungültig.' });
    const staffId = payload.staff_id, staffName = payload.staff_name;
    if (typeof staffId !== 'string' || typeof staffName !== 'string' || !staffName || staffName.length > 80) return reply(400, { error: 'Mitarbeiter fehlt.' });
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    const token = randomToken();
    const now = Date.now();
    const { error } = await db.from('pos_mobile_pairings').insert({
      kind: 'pfand', code, token_hash: await sha(token), session_id: session.id, location: session.location,
      staff_id: staffId, staff_name: staffName, pfand_amount: round2(pfandAmount),
      code_expires_at: new Date(now + CODE_MINUTES * 60_000).toISOString(),
      expires_at: new Date(now + PFAND_HOURS * 3_600_000).toISOString(),
      // Der Token wird erst beim Einlösen des Codes ausgegeben; bis dahin liegt er nur gehasht vor.
      last_used_at: null, tablet_seen_at: new Date(now).toISOString(),
    });
    if (error) return reply(503, { error: 'Kopplung konnte nicht angelegt werden.' });
    // Klartext-Token kurz zwischenspeichern ist nicht nötig: beim Einlösen wird ein neuer Token erzeugt.
    return reply(200, { code, expires_at: now + CODE_MINUTES * 60_000, location: session.location });
  }

  // ---- Handy: Code einlösen ----
  if (action === 'pair_claim') {
    const key = 'claim:' + clientKey(request);
    if (await tooManyFails(db, key)) return reply(429, { error: 'Zu viele Versuche. Bitte 10 Minuten warten.' });
    const code = payload.code;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) { await recordFail(db, key); return reply(400, { error: 'Code ungültig.' }); }
    const { data: row } = await db.from('pos_mobile_pairings').select('*').eq('code', code).eq('kind', 'pfand')
      .is('claimed_at', null).is('revoked_at', null).gt('code_expires_at', new Date().toISOString()).maybeSingle();
    if (!row) { await recordFail(db, key); return reply(404, { error: 'Code unbekannt oder abgelaufen. Am Tablet neu koppeln.' }); }
    const session = await sessionOrTest(db, row.session_id, String(row.location));
    if (!session || !isOpen(session.data)) return reply(409, { error: 'Die Kasse ist nicht mehr offen.' });
    const token = randomToken();
    const { data: claimed } = await db.from('pos_mobile_pairings')
      .update({ claimed_at: new Date().toISOString(), phone_seen_at: new Date().toISOString(), token_hash: await sha(token), code: null })
      .eq('id', row.id).is('claimed_at', null).select('id').maybeSingle();
    if (!claimed) return reply(409, { error: 'Code wurde bereits verwendet.' });
    return reply(200, { token, location: row.location, session_id: row.session_id, staff_name: row.staff_name, pfand_amount: Number(row.pfand_amount), test: isTestId(row.session_id) });
  }

  // ---- Handy: Kopplung selbst beenden (X → Ja) ----
  if (action === 'pfand_unpair') {
    if (typeof payload.token === 'string' && payload.token.length === 64) {
      await db.from('pos_mobile_pairings').update({ revoked_at: new Date().toISOString() }).eq('token_hash', await sha(payload.token)).eq('kind', 'pfand');
    }
    return reply(200, { ok: true });
  }

  // ---- Handy: Kopplung prüfen ----
  if (action === 'pfand_status') {
    const pairing = await pairingByToken(db, payload.token, 'pfand');
    if (!pairing) return reply(410, { error: 'Kopplung beendet.' });
    const session = await sessionOrTest(db, String(pairing.session_id), String(pairing.location));
    if (!session || !isOpen(session.data)) { await revokePairing(db, pairing.id); return reply(410, { error: 'Kasse geschlossen. Kopplung beendet.' }); }
    // Meldet das Handy eine Bedienung der letzten 30 s, gilt das als Aktivität (last_used_at); reiner Statuskontakt nicht.
    const activeAgo = Number(payload.active_ago_ms);
    const seen: Record<string, string> = { phone_seen_at: new Date().toISOString() };
    if (Number.isFinite(activeAgo) && activeAgo >= 0 && activeAgo < 30_000) seen.last_used_at = new Date(Date.now() - activeAgo).toISOString();
    await db.from('pos_mobile_pairings').update(seen).eq('id', pairing.id);
    return reply(200, { ok: true, expires_at: pairing.expires_at, location: pairing.location, staff_name: pairing.staff_name, pfand_amount: Number(pairing.pfand_amount), test: isTestId(pairing.session_id) });
  }

  // ---- Handy: Pfand-Retoure buchen ----
  if (action === 'pfand_book') {
    const pairing = await pairingByToken(db, payload.token, 'pfand');
    if (!pairing) return reply(410, { error: 'Kopplung beendet. Am Tablet neu koppeln.' });
    const session = await sessionOrTest(db, String(pairing.session_id), String(pairing.location));
    if (!session || !isOpen(session.data)) { await revokePairing(db, pairing.id); return reply(410, { error: 'Kasse geschlossen. Kopplung beendet.' }); }
    const id = payload.id, count = Number(payload.count);
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) return reply(400, { error: 'Bon-ID ungültig.' });
    if (!Number.isInteger(count) || count < 1 || count > 999) return reply(400, { error: 'Anzahl ungültig (1–999).' });
    const location = String(pairing.location);
    if (!LOCATIONS.includes(location) || location !== session.location) return reply(409, { error: 'Standort passt nicht.' });
    // Wiederholte Sendung desselben Bons: nicht doppelt buchen.
    const { data: existing } = await db.from('pos_transactions').select('id, data').eq('id', id).maybeSingle();
    if (existing) {
      const prev = existing.data as Record<string, unknown>;
      // Die Buchung trägt kein Handy-Merkmal (wie eine Retoure an der Kasse); Wiederholung erkennt man an Bon-ID, Kassensitzung und Mitarbeiter.
      if (prev.cashSessionId === session.id && prev.employeeId === pairing.staff_id) return reply(200, { ok: true, duplicate: true, total: prev.total });
      return reply(409, { error: 'Bon-ID bereits vergeben.' });
    }
    const unit = Number(pairing.pfand_amount);
    const amount = round2(-count * unit);
    const rate = PFAND_RETURN_RATE[location];
    // Gleiche Form wie eine reine Pfandausgabe an der Kasse (buildCheckoutTransactions/retoureItem, isPfandOnly).
    const pfandNet = amount / (1 + rate / 100);
    const pfandTax = amount - pfandNet;
    const now = Date.now();
    const transaction = {
      id, timestamp: now,
      items: [{
        productId: '__pfand_retoure__', name: 'Pfand-Retoure', price: round2(-unit), quantity: count,
        taxRate: 0, netPrice: round2(-unit), taxAmount: 0, categoryId: '__pfand__', pfand: amount,
        isPfandRetoure: true, pfandTaxRate: rate, pfandNet, pfandTax,
      }],
      subtotal: 0, taxByRate: {}, totalNet: 0, totalTax: 0, totalPfand: amount, total: amount,
      pfandTaxByRate: { [rate]: pfandTax }, pfandNet, paymentMethod: 'cash', location,
      cashSessionId: session.id, employeeId: pairing.staff_id, employeeName: pairing.staff_name,
    };
    if (isTestId(pairing.session_id)) return reply(200, { ok: true, total: amount, test: true }); // Testmodus: nichts speichern
    const generation = await currentGeneration(db);
    const { error } = await db.from('pos_transactions').insert({ id, location, timestamp: now, data: transaction, booking_generation: generation });
    if (error) return reply(503, { error: 'Buchung nicht gespeichert. Bitte erneut senden.' });
    await db.from('pos_mobile_pairings').update({ last_used_at: new Date().toISOString(), phone_seen_at: new Date().toISOString() }).eq('id', pairing.id);
    return reply(200, { ok: true, total: amount });
  }


  // ---- Handykasse: Katalog des Standorts ----
  if (action === 'catalog_get') {
    const pairing = await pairingByToken(db, payload.token, 'pfand');
    if (!pairing) return reply(410, { error: 'Kopplung beendet. Am Tablet neu koppeln.' });
    const session = await sessionOrTest(db, String(pairing.session_id), String(pairing.location));
    if (!session || !isOpen(session.data)) { await revokePairing(db, pairing.id); return reply(410, { error: 'Kasse geschlossen. Kopplung beendet.' }); }
    const location = String(pairing.location) as Loc;
    if (!LOCATIONS.includes(location) || location !== session.location) return reply(409, { error: 'Standort passt nicht.' });
    let catalog;
    try { catalog = await loadCatalog(db); } catch (cause) { return reply(503, { error: cause instanceof Error ? cause.message : 'Katalog nicht lesbar.' }); }
    const products = [...catalog.products.values()].filter(p => p.available && soldAtLocation(p, location) && typeof p.prices?.[location] === 'number')
      .sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))
      .map(p => ({ id: p.id, name: p.name, categoryId: p.categoryId, hasShot: !!p.hasShot, free: !!p.hasIndividualPrice, price: p.prices[location], pfand: Number(p.pfand?.[location] ?? 0), spirit: p.spiritType ?? null }));
    const shots = catalog.shots.map(s => ({ id: s.id, name: s.name, price: shotPriceForLocation(s, location) }));
    await db.from('pos_mobile_pairings').update({ phone_seen_at: new Date().toISOString() }).eq('id', pairing.id);
    return reply(200, { ok: true, location, categories: catalog.categories, products, shots });
  }

  // ---- Handykasse: Verkauf buchen (Preis, Pfand, Steuer und Schuss rechnet der Server) ----
  if (action === 'sale_book') {
    const pairing = await pairingByToken(db, payload.token, 'pfand');
    if (!pairing) return reply(410, { error: 'Kopplung beendet. Am Tablet neu koppeln.' });
    const session = await sessionOrTest(db, String(pairing.session_id), String(pairing.location));
    if (!session || !isOpen(session.data)) { await revokePairing(db, pairing.id); return reply(410, { error: 'Kasse geschlossen. Kopplung beendet.' }); }
    const id = payload.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) return reply(400, { error: 'Bon-ID ungültig.' });
    const payment = payload.payment;
    if (payment !== 'cash' && payment !== 'card') return reply(400, { error: 'Zahlart ungültig.' });
    const location = String(pairing.location) as Loc;
    if (!LOCATIONS.includes(location) || location !== session.location) return reply(409, { error: 'Standort passt nicht.' });
    const { data: existing } = await db.from('pos_transactions').select('id, data').eq('id', id).maybeSingle();
    if (existing) {
      const prev = existing.data as Record<string, unknown>;
      if (prev.cashSessionId === session.id && prev.employeeId === pairing.staff_id) return reply(200, { ok: true, duplicate: true, total: prev.total });
      return reply(409, { error: 'Bon-ID bereits vergeben.' });
    }
    const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
    const lines: SaleLine[] = rawLines.map((l: Record<string, unknown>) => ({ productId: String(l?.productId ?? ''), quantity: Number(l?.quantity), shots: Array.isArray(l?.shots) ? l.shots.map(String) : [] }));
    // Pfand-Retoure im selben Bon (Handykasse): Anzahl vom Handy, Betrag je Stück aus der Kopplung.
    const retoureCount = payload.retoure === undefined || payload.retoure === null ? 0 : Number(payload.retoure);
    if (!Number.isInteger(retoureCount) || retoureCount < 0 || retoureCount > 999) return reply(400, { error: 'Retoure-Anzahl ung\u00fcltig (0\u2013999).' });
    const retoure = retoureCount > 0 ? { count: retoureCount, unit: Number(pairing.pfand_amount) } : null;
    let transactions;
    try {
      const catalog = await loadCatalog(db);
      const resolved = resolveLines(lines, catalog.products, catalog.shots, location, retoure !== null);
      transactions = buildSaleTransactions(resolved, retoure, location, payment, id, Date.now());
    } catch (cause) { return reply(422, { error: cause instanceof Error ? cause.message : 'Warenkorb ung\u00fcltig.' }); }
    if (isTestId(pairing.session_id)) return reply(200, { ok: true, total: transactions.reduce((sum, t) => sum + Number(t.total), 0), test: true }); // Testmodus: nichts speichern
    const generation = await currentGeneration(db);
    // Alle Teilbuchungen in EINER Anweisung: entweder alle oder keine.
    const { error } = await db.from('pos_transactions').insert(transactions.map(t => ({
      id: t.id, location, timestamp: t.timestamp, booking_generation: generation,
      data: { ...t, cashSessionId: session.id, employeeId: pairing.staff_id, employeeName: pairing.staff_name },
    })));
    if (error) return reply(503, { error: 'Buchung nicht gespeichert. Bitte erneut senden.' });
    await db.from('pos_mobile_pairings').update({ last_used_at: new Date().toISOString(), phone_seen_at: new Date().toISOString() }).eq('id', pairing.id);
    return reply(200, { ok: true, total: transactions.reduce((sum, t) => sum + Number(t.total), 0) });
  }

  // ---- Administrator: Namensliste für die Auswahl (nur Namen, keine Daten) ----
  if (action === 'admin_names') {
    const { data: rows } = await db.from('pos_staff_users').select('data').eq('deleted', false)
      .eq('data->>role', 'administrator').eq('data->>active', 'true').limit(50);
    const names = (rows ?? []).map(r => String((r.data as Record<string, unknown>).name ?? '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b, 'de'));
    return reply(200, { names });
  }

  // ---- Administrator: Anmeldung mit persönlichem Passwort ----
  if (action === 'admin_login') {
    const key = 'admin:' + clientKey(request);
    if (await tooManyFails(db, key)) return reply(429, { error: 'Zu viele Versuche. Bitte 10 Minuten warten.' });
    const name = payload.name, password = payload.password;
    if (typeof name !== 'string' || typeof password !== 'string' || !name.trim() || !password || password.length > 256) {
      return reply(400, { error: 'Name und Passwort eingeben.' });
    }
    const { data: rows } = await db.from('pos_staff_users').select('data').eq('deleted', false)
      .eq('data->>role', 'administrator').eq('data->>active', 'true').limit(200);
    const admin = (rows ?? []).map(r => r.data as Record<string, unknown>)
      .find(a => String(a.name ?? '').trim().toLowerCase() === name.trim().toLowerCase());
    const valid = admin && await verifyExistingStaffPassword(password, (admin.passwordSalt as string) ?? null, (admin.passwordHash as string) ?? null);
    if (!valid) { await recordFail(db, key); return reply(403, { error: 'Name oder Passwort nicht korrekt.' }); }
    const token = randomToken();
    await db.from('pos_mobile_pairings').insert({
      kind: 'admin', token_hash: await sha(token), staff_id: String(admin.id ?? ''), staff_name: String(admin.name ?? ''),
      claimed_at: new Date().toISOString(), expires_at: new Date(Date.now() + ADMIN_MINUTES * 60_000).toISOString(),
    });
    return reply(200, { token, name: admin.name, expires_in_min: ADMIN_MINUTES });
  }
  if (action === 'admin_logout') {
    if (typeof payload.token === 'string') await db.from('pos_mobile_pairings').update({ revoked_at: new Date().toISOString() }).eq('token_hash', await sha(payload.token));
    return reply(200, { ok: true });
  }

  // ---- Administrator: offene Kassen (nur lesen) ----
  if (action === 'admin_overview') {
    const pairing = await pairingByToken(db, payload.token, 'admin');
    if (!pairing) return reply(401, { error: 'Anmeldung abgelaufen. Bitte neu anmelden.' });
    // Jede Abfrage verlängert die Anmeldung (Sitzung läuft nach 30 Minuten ohne Nutzung ab).
    await db.from('pos_mobile_pairings').update({ last_used_at: new Date().toISOString(), expires_at: new Date(Date.now() + ADMIN_MINUTES * 60_000).toISOString() }).eq('id', pairing.id);
    const generation = await currentGeneration(db);
    const { data: sessionRows } = await db.from('pos_cash_sessions').select('id, location, data').eq('booking_generation', generation);
    const allRows = sessionRows ?? [];
    const dayRange = typeof payload.date === 'string' ? berlinDayRange(payload.date) : null;
    const closedAtOf0 = (d: Record<string, unknown>) => Number(d.closedAt ?? d.dailyCloseFinalizedAt ?? 0);
    const open = dayRange ? [] : allRows.filter(row => isOpen(row.data as Record<string, unknown>));
    const dayRows = dayRange ? allRows.filter(row => {
      const d = row.data as Record<string, unknown>;
      return Number(d.openedAt ?? 0) <= dayRange.end && (isOpen(d) || closedAtOf0(d) + 60_000 >= dayRange.start);
    }) : [];
    const openLocations = new Set(open.map(row => row.location));
    const closedAtOf = (d: Record<string, unknown>) => Number(d.closedAt ?? d.dailyCloseFinalizedAt ?? 0);
    const latestClosed = new Map<string, (typeof allRows)[number]>();
    if (!dayRange) for (const row of allRows) {
      if (isOpen(row.data as Record<string, unknown>) || openLocations.has(row.location)) continue;
      const prev = latestClosed.get(row.location);
      if (!prev || closedAtOf(row.data as Record<string, unknown>) > closedAtOf(prev.data as Record<string, unknown>)) latestClosed.set(row.location, row);
    }
    const result = [];
    for (const row of dayRange ? dayRows : [...open, ...latestClosed.values()]) {
      const s = row.data as Record<string, unknown>;
      const isClosedRow = !isOpen(s);
      const closedAt = isClosedRow ? closedAtOf(s) : null;
      const openedAt = Number(s.openedAt ?? 0);
      let txQuery = db.from('pos_transactions').select('data').eq('booking_generation', generation)
        .eq('location', row.location).gte('timestamp', dayRange ? Math.max(openedAt, dayRange.start) : openedAt);
      if (closedAt || dayRange) txQuery = txQuery.lte('timestamp', Math.min(closedAt ? closedAt + 60_000 : Infinity, dayRange ? dayRange.end : Infinity));
      const { data: txRows } = await txQuery.order('timestamp', { ascending: false }).limit(2000);
      const txs = (txRows ?? []).map(t => t.data as Record<string, unknown>)
        .filter(t => !t.cashSessionId || t.cashSessionId === row.id);
      const { data: stornoRows } = await db.from('pos_stornos').select('original_transaction_id, cash_effect_cents, card_effect_cents, gross_amount_cents, original_receipt_snapshot')
        .eq('booking_generation', generation).eq('cash_session_id', row.id);
      const stornoIds = new Set((stornoRows ?? []).map(r => r.original_transaction_id));
      let total = 0, goods = 0, pfand = 0, cash = 0, card = 0, pfandIn = 0, pfandBack = 0;
      for (const t of txs) {
        const amount = Number(t.total ?? 0);
        total += amount; goods += Number(t.subtotal ?? 0); pfand += Number(t.totalPfand ?? 0);
        if (t.paymentMethod === 'card') card += amount; else cash += amount;
        // 6.12.: Pfand eingenommen (Ware) und Pfand-Retoure (zurückgegeben) getrennt, wie in der Tagesinfo am Tablet.
        for (const i of (Array.isArray(t.items) ? t.items as Array<Record<string, unknown>> : [])) {
          const amountPfand = Number(i.pfand ?? 0);
          if (i.isPfandRetoure) pfandBack += Math.abs(amountPfand); else if (amountPfand > 0) pfandIn += amountPfand;
        }
      }
      // 6.12.: Ein Storno nimmt den ganzen Beleg zurück (Bar/Karte, Ware, Pfand), wie in der Tagesinfo am Tablet.
      const txIdSet = new Set(txs.map(t => String(t.id)));
      for (const st of (stornoRows ?? [])) {
        if (!txIdSet.has(String(st.original_transaction_id))) continue; // Storno zu einem Beleg außerhalb dieser Ansicht (z. B. anderer Tag): hier nicht abziehen
        const snap = st.original_receipt_snapshot as Record<string, unknown> | null;
        total += Number(st.cash_effect_cents ?? 0) / 100 + Number(st.card_effect_cents ?? 0) / 100;
        cash += Number(st.cash_effect_cents ?? 0) / 100; card += Number(st.card_effect_cents ?? 0) / 100;
        if (snap) {
          goods -= Number(snap.subtotal ?? 0); pfand -= Number(snap.totalPfand ?? 0);
          for (const i of (Array.isArray(snap.items) ? snap.items as Array<Record<string, unknown>> : [])) {
            const amountPfand = Number(i.pfand ?? 0);
            if (i.isPfandRetoure) pfandBack -= Math.abs(amountPfand); else if (amountPfand > 0) pfandIn -= amountPfand;
          }
        }
      }
      const stornoGross = (stornoRows ?? []).filter(r => txIdSet.has(String(r.original_transaction_id))).reduce((sum, r) => sum + Number(r.gross_amount_cents ?? 0), 0) / 100;
      const entries = Array.isArray(s.entries) ? s.entries as Array<Record<string, unknown>> : [];
      const entrySum = entries.reduce((sum, e) => sum + (e.type === 'deposit' ? 1 : -1) * Number(e.amount ?? 0), 0);
      const intervals = Array.isArray(s.staffLoginIntervals) ? s.staffLoginIntervals as Array<Record<string, unknown>> : [];
      const loggedIn = [...new Set(intervals.filter(i => i.logoutAt == null).map(i => String(i.staffName ?? '')))].filter(Boolean);
      result.push({
        status: isClosedRow ? 'closed' : 'open', closed_at: closedAt,
        closing_balance: isClosedRow ? round2(Number(s.closingBalance ?? 0) - Number(s.closingWithdrawalAmount ?? 0)) : null,
        session_id: row.id, location: row.location, opened_at: openedAt, opened_by: s.openedByName ?? null,
        opening_balance: Number(s.openingBalance ?? 0), logged_in: loggedIn,
        receipts: txs.length, total: round2(total), goods: round2(goods), pfand: round2(pfand), pfand_in: round2(pfandIn), pfand_back: round2(pfandBack),
        cash: round2(cash), card: round2(card), storno_gross: round2(stornoGross),
        cash_balance: isClosedRow ? round2(Number(s.closingBalance ?? 0) - Number(s.closingWithdrawalAmount ?? 0)) : dayRange ? null : round2(Number(s.openingBalance ?? 0) + cash + entrySum),
        last_receipt_at: txs[0] ? Number(txs[0].timestamp) : null,
        recent: txs.slice(0, 40).map(t => ({
          id: t.id, at: Number(t.timestamp), total: Number(t.total ?? 0), payment: t.paymentMethod, employee: t.employeeName ?? null,
          storno: stornoIds.has(t.id),
          items: (Array.isArray(t.items) ? t.items as Array<Record<string, unknown>> : []).map(i => `${i.quantity}× ${i.name ?? ''}${i.shotName ? ' + ' + i.shotName : ''}`),
        })),
      });
    }
    result.sort((a, b) => String(a.location).localeCompare(String(b.location)));
    return reply(200, { server_time: Date.now(), admin: pairing.staff_name, sessions: result });
  }
  return reply(400, { error: 'Unbekannte Aktion.' });
});
