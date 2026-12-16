-- OSR-17: maintain a hard-bounce/complaint suppression list written by the
-- Resend webhook and checked before marketing/verification email. Only the
-- service role may read or write it; anon/authenticated have no access.
begin;

do $$
begin
  if to_regclass('public.email_suppressions') is null then
    execute $ddl$
      create table "public"."email_suppressions" (
        email text primary key,
        reason text not null default 'bounced',
        provider_event_id text unique,
        created_at timestamptz not null default now()
      )
    $ddl$;
  end if;
end $$;

create index if not exists email_suppressions_created_at_idx
  on public.email_suppressions (created_at);

alter table public.email_suppressions enable row level security;
revoke all on public.email_suppressions from public, anon, authenticated;
grant select, insert, update, delete on public.email_suppressions to service_role;

-- Retention helper: callers choose the cutoff explicitly (no implicit policy).
create or replace function public.admin_prune_email_suppressions(p_before timestamptz)
returns integer
language sql security definer set search_path = public as $$
  with removed as (
    delete from public.email_suppressions
     where p_before is not null and created_at < p_before
    returning 1
  )
  select count(*)::integer from removed;
$$;

revoke all on function public.admin_prune_email_suppressions(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_prune_email_suppressions(timestamptz) to service_role;

notify pgrst, 'reload schema';
commit;
