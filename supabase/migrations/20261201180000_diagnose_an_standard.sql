/*
# Diagnose: AN ist Standard, AUS nur über den Diagnose-Dienst (1.12.2026)
- Geräte dürfen sich selbst auf AN stellen (auch beim Anlegen).
- AUS setzt nur die Edge Function woodmo-v3-diagnostics nach Passwortprüfung (service_role).
- Befehle setzen weiterhin nur service_role; Geräte dürfen sie nur löschen.
(Auf der Testdatenbank am 1.12. bereits angewendet.)
*/
CREATE OR REPLACE FUNCTION public.guard_device_diagnostics()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
DECLARE
  v_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role');
BEGIN
  IF v_role = 'service_role' OR v_role IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.mode = 'off' OR NEW.pending_command IS NOT NULL THEN
      RAISE EXCEPTION 'Ausschalten und Befehle nur über den Diagnose-Dienst mit Passwort.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.mode IS DISTINCT FROM OLD.mode AND NEW.mode = 'off' THEN
    RAISE EXCEPTION 'Ausschalten nur über den Diagnose-Dienst mit Passwort.' USING ERRCODE = '42501';
  END IF;
  IF NEW.pending_command IS NOT NULL AND NEW.pending_command IS DISTINCT FROM OLD.pending_command THEN
    RAISE EXCEPTION 'Befehle dürfen Geräte nur löschen, nicht setzen.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
