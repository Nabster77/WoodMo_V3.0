/*
# Geräteverwaltung: dauerhafte Registrierung, eindeutige Standardnamen, Archiv (1.12.2026)

1. Summary
- Neue Spalten: device_no (laufende Nummer für „Gerät N“), env ('live'/'test'), update_source, registered_at, archived_at.
- register_device(): legt ein Gerät genau einmal an. Gleiche ID erneut = vorhandene Zeile, Zähler bleibt gleich.
  Neue Geräte bekommen zentral den nächsten freien Namen „Gerät N“; parallele Registrierungen laufen unter einer
  Transaktionssperre nacheinander, dadurch ist jeder neue Name eindeutig.
- Vorhandene Gerätenamen (auch aus Live 3.46) bleiben bestehen. Nur doppelte Namen werden unterscheidbar gemacht:
  das älteste Gerät behält den Namen (z. B. „Tablet“), das zweite heißt „Tablet 1“, das dritte „Tablet 2“ usw.
- rename_device(): Umbenennen nur, wenn der Name nicht schon von einem anderen Gerät belegt ist.
- set_device_archived(): Archivieren/Reaktivieren betrifft nur diese Listenzeile (ID und Name bleiben).
  Buchungen, Kassensitzungen und die lokale Warteschlange werden nicht angefasst.

2. Security
- Alle Funktionen nur für das Kassenkonto (admin@kasse.local), wie die bestehenden Tabellenrichtlinien.
- Keine Löschung; keine Änderung an Modus-/Befehlsregeln (Trigger guard_device_diagnostics bleibt).
*/
ALTER TABLE public.pos_device_diagnostics ADD COLUMN IF NOT EXISTS device_no integer;
ALTER TABLE public.pos_device_diagnostics ADD COLUMN IF NOT EXISTS env text CHECK (env IS NULL OR env IN ('live','test'));
ALTER TABLE public.pos_device_diagnostics ADD COLUMN IF NOT EXISTS update_source text CHECK (update_source IS NULL OR char_length(update_source) <= 200);
ALTER TABLE public.pos_device_diagnostics ADD COLUMN IF NOT EXISTS registered_at timestamptz;
ALTER TABLE public.pos_device_diagnostics ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- Bestehende Zeilen: Registrierungszeit nachtragen, Namen bleiben wie sie sind.
UPDATE public.pos_device_diagnostics SET registered_at = COALESCE(registered_at, created_at) WHERE registered_at IS NULL;

-- Doppelte Namen einmalig unterscheidbar machen (ältestes Gerät behält den Namen, weitere bekommen 1, 2, …).
DO $dedupe$
DECLARE r record; v_base text; v_n integer; v_new text;
BEGIN
  FOR r IN
    SELECT d.device_id, btrim(d.label) AS base,
           row_number() OVER (PARTITION BY lower(btrim(d.label)) ORDER BY COALESCE(d.registered_at, d.created_at), d.device_id) AS pos
    FROM public.pos_device_diagnostics d WHERE btrim(d.label) <> ''
  LOOP
    CONTINUE WHEN r.pos = 1;
    v_base := r.base; v_n := r.pos - 1;
    LOOP
      v_new := left(v_base, 36) || ' ' || v_n;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_device_diagnostics x WHERE lower(btrim(x.label)) = lower(v_new));
      v_n := v_n + 1;
    END LOOP;
    UPDATE public.pos_device_diagnostics SET label = v_new WHERE device_id = r.device_id;
  END LOOP;
END;
$dedupe$;

CREATE OR REPLACE FUNCTION public.register_device(
  p_device_id text, p_label text, p_location text, p_app_version text, p_env text, p_update_source text)
RETURNS TABLE(device_id text, label text, device_no integer, archived boolean, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_row public.pos_device_diagnostics%ROWTYPE;
  v_label text := NULLIF(btrim(COALESCE(p_label, '')), '');
  v_no integer;
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin@kasse.local' THEN
    RAISE EXCEPTION 'Nicht berechtigt.' USING ERRCODE = '42501';
  END IF;
  IF p_device_id IS NULL OR char_length(p_device_id) NOT BETWEEN 8 AND 64 THEN
    RAISE EXCEPTION 'Geräte-ID ungültig.' USING ERRCODE = '22023';
  END IF;
  -- Alle Registrierungen nacheinander: eindeutige Namen auch bei gleichzeitigen Anfragen.
  PERFORM pg_advisory_xact_lock(hashtext('woodmo-device-register'));

  SELECT * INTO v_row FROM public.pos_device_diagnostics d WHERE d.device_id = p_device_id;
  IF FOUND THEN
    -- Bereits registriert: nichts hochzählen. Nur fehlende Angaben ergänzen; ein vorhandener Name bleibt.
    UPDATE public.pos_device_diagnostics d SET
      label = CASE WHEN btrim(d.label) = '' THEN COALESCE(v_label, d.label) ELSE d.label END,
      env = COALESCE(d.env, p_env),
      update_source = COALESCE(d.update_source, p_update_source),
      registered_at = COALESCE(d.registered_at, d.created_at, now())
    WHERE d.device_id = p_device_id
    RETURNING * INTO v_row;
    RETURN QUERY SELECT v_row.device_id, v_row.label, v_row.device_no, v_row.archived_at IS NOT NULL, false;
    RETURN;
  END IF;

  -- Neues Gerät. Ein schon am Gerät gespeicherter Name (z. B. aus Live 3.46) bleibt bestehen;
  -- ist er schon an ein anderes Gerät vergeben, wird eine Zahl angehängt („Tablet“ -> „Tablet 1“).
  IF v_label IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_device_diagnostics d WHERE lower(btrim(d.label)) = lower(v_label)) THEN
    v_no := 1;
    LOOP
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_device_diagnostics d WHERE lower(btrim(d.label)) = lower(left(v_label, 36) || ' ' || v_no));
      v_no := v_no + 1;
    END LOOP;
    v_label := left(v_label, 36) || ' ' || v_no;
    v_no := NULL;
  END IF;
  IF v_label IS NULL THEN
    SELECT COALESCE(MAX(d.device_no), 0) + 1 INTO v_no FROM public.pos_device_diagnostics d;
    LOOP
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_device_diagnostics d WHERE lower(btrim(d.label)) = lower('Gerät ' || v_no));
      v_no := v_no + 1;
    END LOOP;
    v_label := 'Gerät ' || v_no;
  END IF;

  INSERT INTO public.pos_device_diagnostics
    (device_id, label, location, app_version, mode, reported_at, device_no, env, update_source, registered_at)
  VALUES (p_device_id, left(v_label, 80), left(p_location, 40), left(p_app_version, 40), 'on', now(), v_no,
          p_env, left(p_update_source, 200), now())
  RETURNING * INTO v_row;
  RETURN QUERY SELECT v_row.device_id, v_row.label, v_row.device_no, false, true;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.rename_device(p_device_id text, p_label text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE v_label text := btrim(COALESCE(p_label, ''));
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin@kasse.local' THEN
    RAISE EXCEPTION 'Nicht berechtigt.' USING ERRCODE = '42501';
  END IF;
  IF v_label = '' OR char_length(v_label) > 40 THEN
    RAISE EXCEPTION 'Bitte einen Namen mit 1 bis 40 Zeichen eingeben.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('woodmo-device-register'));
  IF EXISTS (SELECT 1 FROM public.pos_device_diagnostics d
             WHERE lower(btrim(d.label)) = lower(v_label) AND d.device_id <> p_device_id) THEN
    RAISE EXCEPTION 'Der Name „%“ ist schon an ein anderes Gerät vergeben.', v_label USING ERRCODE = '23505';
  END IF;
  UPDATE public.pos_device_diagnostics d SET label = v_label WHERE d.device_id = p_device_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gerät nicht registriert.' USING ERRCODE = 'P0002'; END IF;
  RETURN v_label;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.set_device_archived(p_device_id text, p_archived boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF (auth.jwt() ->> 'email') IS DISTINCT FROM 'admin@kasse.local' THEN
    RAISE EXCEPTION 'Nicht berechtigt.' USING ERRCODE = '42501';
  END IF;
  -- Nur der Listeneintrag; keine anderen Tabellen.
  UPDATE public.pos_device_diagnostics d
    SET archived_at = CASE WHEN p_archived THEN COALESCE(d.archived_at, now()) ELSE NULL END
    WHERE d.device_id = p_device_id;
  RETURN FOUND;
END;
$fn$;

REVOKE ALL ON FUNCTION public.register_device(text, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rename_device(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_device_archived(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_device(text, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rename_device(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_device_archived(text, boolean) TO authenticated;
