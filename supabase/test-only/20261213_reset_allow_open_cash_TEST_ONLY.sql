-- NUR TESTSERVER (13.12.2026): Reset darf mit offenen Kassen laufen (Kassen bleiben im Backup offen).
-- Live behält die Sperre (20261114140000_woodmo_v3_admin_password_reset_gateway.sql).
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
  v_at:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  INSERT INTO public.pos_booking_resets(reset_at) VALUES(v_at) RETURNING id INTO v_generation;
  RETURN jsonb_build_object('reset_at',v_at,'generation',v_generation);
END;
$woodmo_reset$;
