-- OSR-02: support safe recovery of an interrupted checkout request. The
-- timestamp lets a retry distinguish "the first request is still preparing"
-- from "the process died and the claim can be reused".
begin;

alter table public.checkout_requests
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

notify pgrst, 'reload schema';
commit;
