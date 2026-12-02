-- 03.12.2026: Rücksicherung großer Backups ohne Speicherüberlauf.
-- Vorher wurden die Bon-Listen im Backup (ca. 10 MB) für JEDE Kassensitzung
-- und JEDEN Storno erneut komplett entpackt. Bei 5.235 Bons und 25 Sitzungen
-- lief der Datenbankspeicher über und die Datenbank startete neu (Testserver
-- 02.12.2026, 23:59 Uhr). Jetzt werden die Listen genau einmal in temporäre
-- Tabellen entpackt; Prüfungen und Einfügen laufen über Joins.
-- Gleiche Signatur, gleiche Prüfungen, gleiche Fehlermeldungen, gleiche
-- Rückgabe. Alles bleibt EINE Transaktion: bei einem Fehler wird nichts übernommen.

CREATE OR REPLACE FUNCTION public.restore_pos_clean_backup_v3(p_financial jsonb, p_expected_generation bigint, p_backup_exported_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '1800s'
AS $function$
DECLARE
  v_generation bigint;
  v_session record;
  v_audit_id uuid;
  v_sales_count integer;
  v_sessions_count integer;
  v_storno_count integer;
  v_inserted_sales integer := 0;
  v_inserted_stornos integer := 0;
  v_n integer;
  v_bad text;
BEGIN
  IF auth.uid() IS DISTINCT FROM
     (SELECT u.id FROM auth.users u WHERE u.email='admin@kasse.local' LIMIT 1) THEN
    RAISE EXCEPTION 'Backup-Wiederherstellung nur mit dem Cloud-Administratorkonto erlaubt.'
      USING ERRCODE='42501';
  END IF;
  IF p_backup_exported_at IS NULL OR p_expected_generation IS NULL OR
     p_financial IS NULL OR octet_length(p_financial::text)>15000000 THEN
    RAISE EXCEPTION 'Backup-Zeitstempel oder Umfang ungültig.';
  END IF;
  IF jsonb_typeof(p_financial->'cashSessions')<>'array' OR
     jsonb_typeof(p_financial->'transactions')<>'array' OR
     jsonb_typeof(p_financial->'stornos')<>'array' THEN
    RAISE EXCEPTION 'Finanzdaten im Backup müssen vollständige Listen sein.';
  END IF;

  -- Einmal entpacken.
  DROP TABLE IF EXISTS pg_temp.woodmo_rs_sessions, pg_temp.woodmo_rs_tx, pg_temp.woodmo_rs_st;
  CREATE TEMPORARY TABLE woodmo_rs_sessions ON COMMIT DROP AS
    SELECT value AS v, value->>'id' AS id FROM jsonb_array_elements(p_financial->'cashSessions');
  CREATE TEMPORARY TABLE woodmo_rs_tx ON COMMIT DROP AS
    SELECT value AS v, value->>'id' AS id, value->>'cashSessionId' AS session_id
    FROM jsonb_array_elements(p_financial->'transactions');
  CREATE TEMPORARY TABLE woodmo_rs_st ON COMMIT DROP AS
    SELECT value AS v, value->>'id' AS id, value->>'cashSessionId' AS session_id,
           value->>'originalTransactionId' AS original_id
    FROM jsonb_array_elements(p_financial->'stornos');
  CREATE INDEX ON pg_temp.woodmo_rs_tx(id);
  CREATE INDEX ON pg_temp.woodmo_rs_tx(session_id);
  CREATE INDEX ON pg_temp.woodmo_rs_st(session_id);
  ANALYZE pg_temp.woodmo_rs_sessions; ANALYZE pg_temp.woodmo_rs_tx; ANALYZE pg_temp.woodmo_rs_st;

  SELECT count(*) INTO v_sessions_count FROM pg_temp.woodmo_rs_sessions;
  SELECT count(*) INTO v_sales_count FROM pg_temp.woodmo_rs_tx;
  SELECT count(*) INTO v_storno_count FROM pg_temp.woodmo_rs_st;
  IF v_sessions_count>10000 OR v_sales_count>50000 OR v_storno_count>50000 THEN
    RAISE EXCEPTION 'Backup ist für eine einzelne Transaktion zu groß. Archiv-Massenimport erforderlich.';
  END IF;
  IF (SELECT count(DISTINCT id) FROM pg_temp.woodmo_rs_sessions)<>v_sessions_count OR
     (SELECT count(DISTINCT id) FROM pg_temp.woodmo_rs_tx)<>v_sales_count OR
     (SELECT count(DISTINCT id) FROM pg_temp.woodmo_rs_st)<>v_storno_count THEN
    RAISE EXCEPTION 'Backup enthält doppelte oder ungültige Beleg-IDs.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_temp.woodmo_rs_sessions s
    WHERE NOT coalesce((s.v->>'closed')::boolean,false)
      AND NOT coalesce((s.v->>'discarded')::boolean,false)
      AND s.v->>'closedAt' IS NULL AND s.v->>'dailyCloseFinalizedAt' IS NULL
      AND s.v->'dailyCloseSnapshot' IS NULL
    GROUP BY s.v->>'location' HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'Konflikt: Mehrere offene Kassen am selben Standort in der Sicherung.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('woodmo-v3-booking-generation-reset'));
  LOCK TABLE public.pos_transactions, public.pos_cash_sessions, public.pos_stornos
    IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(max(id),0) INTO v_generation FROM public.pos_booking_resets;
  IF v_generation<>p_expected_generation THEN
    RAISE EXCEPTION 'Die Kasse wurde inzwischen zurückgesetzt: Import bitte neu prüfen.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.pos_transactions WHERE booking_generation=v_generation) OR
     EXISTS(SELECT 1 FROM public.pos_cash_sessions WHERE booking_generation=v_generation) OR
     EXISTS(SELECT 1 FROM public.pos_stornos WHERE booking_generation=v_generation) THEN
    RAISE EXCEPTION 'Import gesperrt: Die aktuelle Kasse enthält Buchungen oder Kassensitzungen.';
  END IF;

  -- Kassensitzungen prüfen.
  IF EXISTS (
    SELECT 1 FROM pg_temp.woodmo_rs_sessions s
    WHERE jsonb_typeof(s.v)<>'object' OR coalesce(s.id,'')='' OR
       s.v->>'location' NOT IN('Friedrichshafen','Bregenz') OR
       jsonb_typeof(s.v->'openingBalance')<>'number' OR
       (jsonb_typeof(s.v->'openingBalance')='number' AND (s.v->>'openingBalance')::numeric<0) OR
       jsonb_typeof(s.v->'openedAt')<>'number' OR
       NOT (s.v ? 'date')
  ) THEN
    RAISE EXCEPTION 'Ungültige Kassensitzung im Backup.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_temp.woodmo_rs_sessions s JOIN public.pos_cash_sessions c ON c.id=s.id) THEN
    RAISE EXCEPTION 'Kassensitzungs-ID bereits im Archiv vergeben.';
  END IF;

  -- Originalbons prüfen (gleiche Regeln wie bisher; NULL-Vergleiche verhalten sich wie im alten IF).
  SELECT coalesce(t.v->>'restoreSourceId', t.id, 'ohne ID') INTO v_bad
  FROM pg_temp.woodmo_rs_tx t
  WHERE jsonb_typeof(t.v)<>'object' OR coalesce(t.id,'')='' OR
     jsonb_typeof(t.v->'timestamp')<>'number' OR
     jsonb_typeof(t.v->'total')<>'number' OR
     (jsonb_typeof(t.v->'total')='number' AND (t.v->>'total')::numeric<0 AND
        NOT woodmo_private.valid_restore_cash_refund(t.v)) OR
     t.v->>'paymentMethod' NOT IN('cash','card') OR
     t.v->>'location' NOT IN('Friedrichshafen','Bregenz') OR
     jsonb_typeof(t.v->'items')<>'array' OR
     jsonb_typeof(t.v->'taxByRate')<>'object'
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Ungültiger Originalbon im Backup (Beleg %).', v_bad;
  END IF;
  SELECT t.id INTO v_bad
  FROM pg_temp.woodmo_rs_tx t LEFT JOIN pg_temp.woodmo_rs_sessions s ON s.id=t.session_id
  WHERE s.id IS NULL OR s.v->>'location'<>t.v->>'location' OR
        (t.v->>'timestamp')::numeric<(s.v->>'openedAt')::numeric
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Buchung % hat keine passende Kassensitzung.', v_bad;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_temp.woodmo_rs_tx t JOIN public.pos_transactions p ON p.id=t.id) THEN
    RAISE EXCEPTION 'Bon-ID bereits im Archiv vergeben.';
  END IF;

  -- Stornobelege prüfen.
  IF EXISTS (
    SELECT 1 FROM pg_temp.woodmo_rs_st s
    WHERE jsonb_typeof(s.v)<>'object' OR
       jsonb_typeof(s.v->'originalSnapshot')<>'object' OR
       s.v->>'paymentMethod' NOT IN('cash','card') OR
       s.v->>'location' NOT IN('Friedrichshafen','Bregenz') OR
       length(trim(coalesce(s.v->>'reason',''))) NOT BETWEEN 3 AND 500
  ) THEN
    RAISE EXCEPTION 'Ungültiger Stornobeleg im Backup.';
  END IF;
  SELECT s.id INTO v_bad
  FROM pg_temp.woodmo_rs_st s LEFT JOIN pg_temp.woodmo_rs_tx o ON o.id=s.original_id
  WHERE o.id IS NULL OR
     o.v->>'cashSessionId'<>s.v->>'cashSessionId' OR
     o.v->>'location'<>s.v->>'location' OR
     o.v->>'paymentMethod'<>s.v->>'paymentMethod' OR
     s.v->'originalSnapshot'<>o.v OR
     round((o.v->>'total')::numeric*100)<>round((s.v->>'grossAmount')::numeric*100) OR
     (s.v->>'paymentMethod'='cash' AND
        (round((s.v->>'cashEffect')::numeric*100) <> -round((o.v->>'total')::numeric*100) OR
         round((s.v->>'cardEffect')::numeric*100) <> 0)) OR
     (s.v->>'paymentMethod'='card' AND
        (round((s.v->>'cardEffect')::numeric*100) <> -round((o.v->>'total')::numeric*100) OR
         round((s.v->>'cashEffect')::numeric*100) <> 0))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Stornobeleg % passt nicht zum Originalbon.', v_bad;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_temp.woodmo_rs_st s JOIN public.pos_stornos p ON p.id=(s.id)::uuid) THEN
    RAISE EXCEPTION 'Storno-ID bereits im Archiv vergeben.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_temp.woodmo_rs_st GROUP BY original_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Ein Originalbon hat mehrere Stornobelege.';
  END IF;

  -- Eine Kassensitzung nach der anderen (älteste zuerst, offene zuletzt):
  -- zuerst offen anlegen, Bons und Stornos dazu, dann den Endstand schreiben.
  FOR v_session IN
    SELECT s.id, s.v FROM pg_temp.woodmo_rs_sessions s
    ORDER BY
      (NOT coalesce((s.v->>'closed')::boolean,false)
        AND NOT coalesce((s.v->>'discarded')::boolean,false)
        AND s.v->>'closedAt' IS NULL AND s.v->>'dailyCloseFinalizedAt' IS NULL
        AND s.v->'dailyCloseSnapshot' IS NULL),
      (s.v->>'openedAt')::numeric, s.id
  LOOP
    INSERT INTO public.pos_cash_sessions(id,location,date,data,booking_generation)
      VALUES(v_session.id, v_session.v->>'location', v_session.v->>'date',
             jsonb_set(v_session.v-'closedAt'-'dailyCloseSnapshot'-'dailyCloseFinalizedAt',
                       '{closed}','false'::jsonb,true),
             v_generation);
    INSERT INTO public.pos_transactions(id,location,timestamp,data,booking_generation)
      SELECT t.id, t.v->>'location', (t.v->>'timestamp')::bigint, t.v, v_generation
      FROM pg_temp.woodmo_rs_tx t WHERE t.session_id=v_session.id
      ORDER BY (t.v->>'timestamp')::numeric, t.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_inserted_sales := v_inserted_sales + v_n;
    INSERT INTO public.pos_stornos(
      id,original_transaction_id,cash_session_id,booking_generation,
      location,recorded_at,employee_id,employee_name,reason,payment_method,
      gross_amount_cents,cash_effect_cents,card_effect_cents,original_receipt_snapshot)
      SELECT (s.id)::uuid, s.original_id, s.session_id, v_generation, s.v->>'location',
        to_timestamp((s.v->>'timestamp')::numeric/1000),
        (s.v->>'employeeId')::uuid, s.v->>'employeeName', s.v->>'reason', s.v->>'paymentMethod',
        round((s.v->>'grossAmount')::numeric*100)::bigint,
        round((s.v->>'cashEffect')::numeric*100)::bigint,
        round((s.v->>'cardEffect')::numeric*100)::bigint,
        s.v->'originalSnapshot'
      FROM pg_temp.woodmo_rs_st s WHERE s.session_id=v_session.id
      ORDER BY (s.v->>'timestamp')::numeric, s.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_inserted_stornos := v_inserted_stornos + v_n;
    UPDATE public.pos_cash_sessions SET data=v_session.v
      WHERE id=v_session.id AND booking_generation=v_generation;
  END LOOP;
  IF v_inserted_sales<>v_sales_count OR v_inserted_stornos<>v_storno_count THEN
    RAISE EXCEPTION 'Wiederherstellung unvollständig (% von % Bons, % von % Stornos). Es wurde nichts übernommen.',
      v_inserted_sales,v_sales_count,v_inserted_stornos,v_storno_count;
  END IF;
  INSERT INTO woodmo_private.pos_clean_restore_audit(
    restored_by,target_generation,backup_exported_at,financial_digest,
    sales_count,sessions_count,storno_count
  ) VALUES(
    auth.uid(),v_generation,p_backup_exported_at,md5(p_financial::text),
    v_sales_count,v_sessions_count,v_storno_count
  ) RETURNING id INTO v_audit_id;
  RETURN jsonb_build_object(
    'generation',v_generation,'audit_id',v_audit_id,
    'transactions',v_sales_count,'cash_sessions',v_sessions_count,'stornos',v_storno_count
  );
END;
$function$;
