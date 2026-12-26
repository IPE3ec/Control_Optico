BEGIN;

CREATE TABLE IF NOT EXISTS public.sri_registry_pichincha (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ruc text NOT NULL CHECK (ruc ~ '^[0-9]{13}$'),
  legal_name text NOT NULL,
  commercial_name text NOT NULL DEFAULT '',
  taxpayer_status text NOT NULL DEFAULT '',
  contributor_class text NOT NULL DEFAULT '',
  contributor_type text NOT NULL DEFAULT '',
  establishment_number text NOT NULL DEFAULT '',
  establishment_status text NOT NULL DEFAULT '',
  province text NOT NULL DEFAULT '',
  canton text NOT NULL DEFAULT '',
  parish text NOT NULL DEFAULT '',
  imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sri_registry_pichincha_ruc_establishment_idx
  ON public.sri_registry_pichincha (ruc, establishment_number);

COMMIT;
