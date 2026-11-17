-- Design creation dates are no longer stored or exposed by the design repository.
set local lock_timeout = '5s';

drop index if exists public.designs_created_at_idx;
drop index if exists public.designs_branch_created_idx;

alter table public.designs
  drop column if exists created_at;
