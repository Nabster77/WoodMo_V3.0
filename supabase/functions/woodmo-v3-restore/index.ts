/** WOODMO V3: übernimmt eine in Teilen hochgeladene Backup-Rücksicherung in EINEM Schritt.
 * Die App lädt die Listen vorher über restore_pos_stage_chunk hoch (je Anfrage < 8 s).
 * Die Übernahme selbst läuft hier über eine direkte Datenbankverbindung mit eigenem
 * Zeitlimit – alles oder nichts in einer Transaktion (woodmo_private.restore_pos_stage_apply). */
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import postgres from 'npm:postgres@3.4.5';

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const count = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 1_000_000;

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
  if (request.method !== 'POST') return reply(405, { error: 'Nur POST erlaubt.' });
  const token = /^Bearer (.+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token || token.startsWith('sb_')) return reply(401, { error: 'Cloud-Anmeldung erforderlich.' });
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const publishableKey = namedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
  const dbUrl = Deno.env.get('SUPABASE_DB_URL') ?? '';
  if (!url || !publishableKey || !dbUrl) return reply(503, { error: 'Rücksicherungsdienst nicht eingerichtet.' });

  let job: unknown; let counts: Record<string, unknown> | null = null;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return reply(413, { error: 'Anfrage zu groß.' });
    const body = JSON.parse(raw) as { job?: unknown; counts?: unknown };
    job = body?.job;
    if (body?.counts && typeof body.counts === 'object' && !Array.isArray(body.counts)) counts = body.counts as Record<string, unknown>;
  } catch { return reply(400, { error: 'Ungültige Anfrage.' }); }
  if (typeof job !== 'string' || !UUID.test(job) || !counts ||
      !count(counts.cashSessions) || !count(counts.transactions) || !count(counts.stornos)) {
    return reply(400, { error: 'Ungültige Anfrage.' });
  }

  // Nur das Cloud-Administratorkonto darf zurücksichern (wie restore_pos_clean_backup_v3).
  const account = createClient(url, publishableKey, {
    global: { headers: { Authorization: 'Bearer ' + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: login, error: loginError } = await account.auth.getUser(token);
  if (loginError || !login.user || login.user.email?.toLowerCase() !== 'admin@kasse.local') {
    return reply(403, { error: 'Backup-Wiederherstellung nur mit dem Cloud-Administratorkonto erlaubt.' });
  }

  const sql = postgres(dbUrl, { prepare: false, max: 1, idle_timeout: 5, connect_timeout: 15 });
  try {
    const rows = await sql.begin(async tx => {
      await tx`SET LOCAL statement_timeout = '140s'`;
      return await tx`SELECT woodmo_private.restore_pos_stage_apply(${job as string}::uuid, ${login.user.id}::uuid,
        ${JSON.stringify({ cashSessions: counts!.cashSessions, transactions: counts!.transactions, stornos: counts!.stornos })}::jsonb) AS result`;
    });
    const result = rows[0]?.result;
    if (!result || typeof result !== 'object') return reply(503, { error: 'Rücksicherung nicht eindeutig bestätigt.' });
    return reply(200, result as Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return reply(409, { error: message || 'Rücksicherung nicht bestätigt. Es wurde nichts übernommen.' });
  } finally {
    await sql.end({ timeout: 5 }).catch(() => undefined);
  }
});
