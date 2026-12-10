-- Running totals for the blast leaderboards (10 Dec 2026, owner approved).
-- Why: tokenblaster_top() and tokenblaster_games() counted every row of tokenblaster_blasts on each
-- request. The all-time board (since null) can't use an index at all: ~0.4 s and a full scan of 8.2M rows
-- per call, ~46k full scans so far. Now they read tokenblaster_blast_totals, one row per
-- (token, game, UTC day), ~100 rows in all.
-- Exact, not estimated: statement-level triggers on tokenblaster_blasts keep the totals in step with every
-- insert, update and delete. The indexer's upsert (worker/indexer.ts) can change a row's game or
-- block_time, which can move it to another bucket. A windowed call (24h/7d/30d) counts raw rows for the
-- partial first day through tokenblaster_blasts_time_idx and takes whole days from the totals.
-- Same signatures, return types and grants as before; callers don't change.

create table if not exists public.tokenblaster_blast_totals (
  token text not null,
  game text not null,  -- '' = untagged (blasts.game is null)
  day date not null,   -- UTC day of coalesce(block_time, seen_at)
  blasts bigint not null,
  primary key (token, game, day)
);
alter table public.tokenblaster_blast_totals enable row level security;  -- no policies: read through the functions only
create index if not exists tokenblaster_blast_totals_day_idx on public.tokenblaster_blast_totals (day);

create or replace function public.tokenblaster_blast_totals_apply()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into tokenblaster_blast_totals as t (token, game, day, blasts)
    select token, coalesce(game, ''), (coalesce(block_time, seen_at) at time zone 'UTC')::date, count(*)
    from new_rows group by 1, 2, 3 order by 1, 2, 3
    on conflict (token, game, day) do update set blasts = t.blasts + excluded.blasts;
  elsif tg_op = 'DELETE' then
    update tokenblaster_blast_totals t set blasts = t.blasts - o.c
    from (select token, coalesce(game, '') g, (coalesce(block_time, seen_at) at time zone 'UTC')::date d, count(*) c
          from old_rows group by 1, 2, 3) o
    where t.token = o.token and t.game = o.g and t.day = o.d;
  else
    -- Only rows whose bucket moved (most upserts rewrite the same values).
    insert into tokenblaster_blast_totals as t (token, game, day, blasts)
    select n.token, coalesce(n.game, ''), (coalesce(n.block_time, n.seen_at) at time zone 'UTC')::date, count(*)
    from old_rows o join new_rows n using (txid)
    where (o.token, coalesce(o.game, ''), (coalesce(o.block_time, o.seen_at) at time zone 'UTC')::date)
          is distinct from (n.token, coalesce(n.game, ''), (coalesce(n.block_time, n.seen_at) at time zone 'UTC')::date)
    group by 1, 2, 3 order by 1, 2, 3
    on conflict (token, game, day) do update set blasts = t.blasts + excluded.blasts;
    update tokenblaster_blast_totals t set blasts = t.blasts - m.c
    from (select o.token, coalesce(o.game, '') g, (coalesce(o.block_time, o.seen_at) at time zone 'UTC')::date d, count(*) c
          from old_rows o join new_rows n using (txid)
          where (o.token, coalesce(o.game, ''), (coalesce(o.block_time, o.seen_at) at time zone 'UTC')::date)
                is distinct from (n.token, coalesce(n.game, ''), (coalesce(n.block_time, n.seen_at) at time zone 'UTC')::date)
          group by 1, 2, 3) m
    where t.token = m.token and t.game = m.g and t.day = m.d;
  end if;
  return null;
end $$;
revoke all on function public.tokenblaster_blast_totals_apply() from public;

-- Backfill and triggers in one transaction under a write lock, so no blast is counted twice or missed.
-- The backfill takes ~1 s; the indexer's writes wait for it rather than fail.
begin;
lock table public.tokenblaster_blasts in share row exclusive mode;
drop trigger if exists tokenblaster_blast_totals_ins on public.tokenblaster_blasts;
drop trigger if exists tokenblaster_blast_totals_upd on public.tokenblaster_blasts;
drop trigger if exists tokenblaster_blast_totals_del on public.tokenblaster_blasts;
create trigger tokenblaster_blast_totals_ins after insert on public.tokenblaster_blasts
  referencing new table as new_rows for each statement execute function public.tokenblaster_blast_totals_apply();
create trigger tokenblaster_blast_totals_upd after update on public.tokenblaster_blasts
  referencing old table as old_rows new table as new_rows for each statement execute function public.tokenblaster_blast_totals_apply();
create trigger tokenblaster_blast_totals_del after delete on public.tokenblaster_blasts
  referencing old table as old_rows for each statement execute function public.tokenblaster_blast_totals_apply();
truncate public.tokenblaster_blast_totals;
insert into public.tokenblaster_blast_totals (token, game, day, blasts)
select token, coalesce(game, ''), (coalesce(block_time, seen_at) at time zone 'UTC')::date, count(*)
from public.tokenblaster_blasts group by 1, 2, 3;
commit;

-- Whole UTC days from the totals; the partial first day (since → next UTC midnight) from raw rows.
-- Bounds are computed from `since` inline (not a CTE) so the raw part stays an index range scan.
create or replace function public.tokenblaster_top(since timestamptz default null, max_rows integer default 25)
returns table (token text, blasts bigint)
language sql stable security definer set search_path = public as $$
  select x.token, sum(x.c)::bigint as blasts
  from (
    select t.token, t.blasts as c from public.tokenblaster_blast_totals t where since is null or t.day >= (since at time zone 'UTC')::date + 1
    union all
    select b.token, count(*) from public.tokenblaster_blasts b
    where since is not null
      and coalesce(b.block_time, b.seen_at) >= since
      and coalesce(b.block_time, b.seen_at) < (((since at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC')
    group by b.token
  ) x
  group by x.token
  having sum(x.c) > 0
  order by blasts desc, x.token
  limit least(max_rows, 100);
$$;

create or replace function public.tokenblaster_games(since timestamptz default null)
returns table (game text, blasts bigint)
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(x.g, ''), 'untagged') as game, sum(x.c)::bigint as blasts
  from (
    select t.game as g, t.blasts as c from public.tokenblaster_blast_totals t where since is null or t.day >= (since at time zone 'UTC')::date + 1
    union all
    select coalesce(b.game, ''), count(*) from public.tokenblaster_blasts b
    where since is not null
      and coalesce(b.block_time, b.seen_at) >= since
      and coalesce(b.block_time, b.seen_at) < (((since at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC')
    group by 1
  ) x
  group by 1
  having sum(x.c) > 0
  order by blasts desc;
$$;
