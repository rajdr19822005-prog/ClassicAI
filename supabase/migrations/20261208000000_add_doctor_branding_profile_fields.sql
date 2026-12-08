ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS clinic_address text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS logo_url text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.update_own_doctor_profile(
  p_doctor_name text,
  p_clinic_name text,
  p_clinic_address text,
  p_logo_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_doctor public.doctors%ROWTYPE;
  v_logo text := btrim(coalesce(p_logo_url, ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF length(btrim(coalesce(p_doctor_name, ''))) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Doctor name must be 2 to 120 characters';
  END IF;
  IF length(btrim(coalesce(p_clinic_name, ''))) > 160 OR
     length(btrim(coalesce(p_clinic_address, ''))) > 500 THEN
    RAISE EXCEPTION 'Profile field exceeds its allowed length';
  END IF;
  IF v_logo <> '' AND (length(v_logo) > 1000 OR v_logo !~* '^https?://') THEN
    RAISE EXCEPTION 'Logo must be an http or https image URL';
  END IF;

  UPDATE public.doctors
     SET doctor_name = btrim(p_doctor_name),
         clinic_name = btrim(coalesce(p_clinic_name, '')),
         clinic_address = btrim(coalesce(p_clinic_address, '')),
         logo_url = v_logo
   WHERE auth_user_id = v_uid AND status = 'Active'
   RETURNING * INTO v_doctor;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active doctor profile not found';
  END IF;

  RETURN jsonb_build_object(
    'doctor_name', v_doctor.doctor_name,
    'clinic_name', v_doctor.clinic_name,
    'clinic_address', v_doctor.clinic_address,
    'logo_url', v_doctor.logo_url,
    'reg_no', v_doctor.reg_no
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_own_doctor_profile(text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_own_doctor_profile(text,text,text,text) TO authenticated;
