-- Defense-in-depth: revoke table-level write privileges (INSERT, UPDATE, DELETE,
-- TRUNCATE, REFERENCES, TRIGGER) from anon on every public table, and from
-- authenticated on every public table except user_addresses and user_profiles
-- (which are protected by auth.uid() RLS policies for customer self-service).

BEGIN;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM anon',
      tbl
    );
    IF tbl NOT IN ('user_addresses', 'user_profiles') THEN
      EXECUTE format(
        'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated',
        tbl
      );
    ELSE
      EXECUTE format(
        'REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated',
        tbl
      );
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
