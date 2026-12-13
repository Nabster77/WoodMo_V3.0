-- NUR TESTSERVER (13.12.2026): Reset = komplett leer. Löscht alle Buchungen, Kassen, Stornos,
-- Tagesabschluss-Berichte, Belegnummern und Zähler (auch aus älteren Runden). Artikel, Warengruppen
-- und Mitarbeiter bleiben (zum Anmelden und Importieren). Live behält Sperre und Historie unverändert.
CREATE OR REPLACE FUNCTION public.reset_pos_bookings_v3_authorized()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $woodmo_reset$
DECLARE
  v_at bigint;
  v_generation bigint;
BEGIN
  IF COALESCE(
       NULLIF(current_setting('request.jwt.claim.role', true), ''),
       NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     ) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Reset gesperrt: Nur serverseitig autorisierter Dienst.' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('woodmo-v3-booking-generation-reset'));
  LOCK TABLE public.pos_transactions, public.pos_cash_sessions, public.pos_stornos IN SHARE ROW EXCLUSIVE MODE;
  ALTER TABLE public.pos_transactions DISABLE TRIGGER USER;
  ALTER TABLE public.pos_cash_sessions DISABLE TRIGGER USER;
  ALTER TABLE public.pos_stornos DISABLE TRIGGER USER;
  DELETE FROM public.pos_stornos;
  DELETE FROM public.pos_transactions;
  DELETE FROM public.pos_cash_sessions;
  ALTER TABLE public.pos_transactions ENABLE TRIGGER USER;
  ALTER TABLE public.pos_cash_sessions ENABLE TRIGGER USER;
  ALTER TABLE public.pos_stornos ENABLE TRIGGER USER;
  DELETE FROM public.pos_daily_close_archive;
  DELETE FROM public.pos_daily_close_receipts;
  DELETE FROM public.pos_daily_close_receipt_counters;
  v_at:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  INSERT INTO public.pos_booking_resets(reset_at) VALUES(v_at) RETURNING id INTO v_generation;
  RETURN jsonb_build_object('reset_at',v_at,'generation',v_generation);
END;
$woodmo_reset$;
