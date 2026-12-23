-- ============================================================================
-- STACK Casino — Supabase Schema (Postgres + Realtime + Atomic RPCs)
-- Paste this entire file into Supabase -> SQL Editor -> New Query -> Run
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Economy Settings (single row id = 1)
create table if not exists public.economy_settings (
  id integer primary key default 1 check (id = 1),
  starting_balance bigint not null default 10000,
  daily_bonus_amount bigint not null default 2500,
  daily_bonus_hours integer not null default 12,
  broke_reload_amount bigint not null default 1000,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
insert into public.economy_settings (id) values (1) on conflict (id) do nothing;

-- 2. Users
create table if not exists public.users (
  id text primary key,
  tg_id text unique,
  username text not null,
  display_name text not null,
  avatar_color text not null,
  balance bigint not null default 10000,
  wagered bigint not null default 0,
  won bigint not null default 0,
  games_played integer not null default 0,
  biggest_win bigint not null default 0,
  biggest_mult double precision not null default 0,
  last_bonus_at bigint not null default 0,
  last_seen_at bigint not null default 0,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  is_banned boolean not null default false,
  is_muted boolean not null default false,
  active_tournament_id text
);

-- 3. Bets / Live Feed
create table if not exists public.bets (
  id text primary key,
  user_id text not null references public.users(id) on delete cascade,
  display_name text not null,
  avatar_color text not null,
  game text not null,
  bet bigint not null,
  payout bigint not null,
  multiplier double precision not null,
  meta text,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
create index if not exists idx_bets_created on public.bets(created_at desc);

-- 4. Chat Messages
create table if not exists public.chat_messages (
  id text primary key,
  user_id text not null,
  display_name text not null,
  avatar_color text not null,
  text text not null,
  is_system boolean not null default false,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
create index if not exists idx_chat_created on public.chat_messages(created_at desc);

-- 5. PvP Coinflip Duels
create table if not exists public.duels (
  id text primary key,
  creator_id text not null,
  creator_name text not null,
  creator_color text not null,
  creator_side text not null check (creator_side in ('heads', 'tails')),
  amount bigint not null,
  status text not null check (status in ('open', 'flipping', 'done', 'cancelled')),
  opponent_id text,
  opponent_name text,
  opponent_color text,
  result_side text,
  winner_id text,
  winner_name text,
  server_seed_hash text not null,
  server_seed text,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  resolved_at bigint,
  flip_starts_at bigint
);

-- 6. Tournaments
create table if not exists public.tournaments (
  id text primary key,
  title text not null,
  host_id text not null,
  host_name text not null,
  duration_sec integer not null,
  start_bank bigint not null,
  buy_in bigint not null default 0,
  prize_pool bigint not null default 0,
  status text not null check (status in ('lobby', 'running', 'finished', 'cancelled')),
  started_at bigint,
  ends_at bigint,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create table if not exists public.tournament_participants (
  tournament_id text not null references public.tournaments(id) on delete cascade,
  user_id text not null references public.users(id) on delete cascade,
  display_name text not null,
  avatar_color text not null,
  balance bigint not null,
  wagered bigint not null default 0,
  won bigint not null default 0,
  games_played integer not null default 0,
  biggest_win bigint not null default 0,
  rank integer,
  prize_won bigint not null default 0,
  joined_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (tournament_id, user_id)
);

-- 7. Live Synced Round Bets (Crash & Roulette)
create table if not exists public.round_bets (
  id text primary key,
  game text not null check (game in ('crash', 'roulette')),
  round_id bigint not null,
  user_id text not null,
  display_name text not null,
  avatar_color text not null,
  bet_type text,
  bet_value integer,
  amount bigint not null,
  auto_cashout double precision,
  cashed_out_at double precision,
  payout bigint not null default 0,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
create index if not exists idx_round_bets_lookup on public.round_bets(game, round_id);

-- 8. Fair Logs & Admin Logs & Transfers
create table if not exists public.fair_logs (
  id text primary key,
  game text not null,
  round_ref text not null,
  server_seed_hash text not null,
  server_seed text not null,
  client_seed text not null,
  nonce bigint not null,
  outcome text not null,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create table if not exists public.admin_logs (
  id text primary key,
  actor text not null,
  action text not null,
  target text not null,
  details text not null,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create table if not exists public.transfers (
  id text primary key,
  from_user_id text not null,
  to_user_id text not null,
  amount bigint not null,
  note text,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- Enable Realtime on live tables
do $$
declare
  t text;
begin
  foreach t in array array['users', 'bets', 'chat_messages', 'duels', 'tournaments', 'tournament_participants', 'round_bets', 'economy_settings']
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

-- Simple friend-club RLS (public anon read/write for game client; admin RPCs check caller TG ID in app)
alter table public.economy_settings enable row level security;
alter table public.users enable row level security;
alter table public.bets enable row level security;
alter table public.chat_messages enable row level security;
alter table public.duels enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_participants enable row level security;
alter table public.round_bets enable row level security;
alter table public.fair_logs enable row level security;
alter table public.admin_logs enable row level security;
alter table public.transfers enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['economy_settings', 'users', 'bets', 'chat_messages', 'duels', 'tournaments', 'tournament_participants', 'round_bets', 'fair_logs', 'admin_logs', 'transfers']
  loop
    execute format('drop policy if exists "allow_all_%I" on public.%I', t, t);
    execute format('create policy "allow_all_%I" on public.%I for all using (true) with check (true)', t, t);
  end loop;
end $$;

-- Atomic balance adjust RPC (prevents race conditions on rapid clicks)
create or replace function public.adjust_main_balance(
  p_user_id text,
  p_delta bigint
) returns bigint
language plpgsql
as $$
declare
  v_new bigint;
begin
  update public.users
  set balance = greatest(0, balance + p_delta),
      last_seen_at = (extract(epoch from now()) * 1000)::bigint
  where id = p_user_id
  returning balance into v_new;
  return v_new;
end;
$$;

-- Atomic debit RPC (returns NULL if insufficient balance or banned)
create or replace function public.debit_active_balance(
  p_user_id text,
  p_amount bigint,
  p_wallet text default 'active'
) returns bigint
language plpgsql
as $$
declare
  v_user record;
  v_tid text;
  v_new bigint;
begin
  if p_amount <= 0 then return null; end if;
  select * into v_user from public.users where id = p_user_id;
  if not found or v_user.is_banned then return null; end if;

  if p_wallet <> 'main' and v_user.active_tournament_id is not null then
    select t.id into v_tid
    from public.tournaments t
    join public.tournament_participants tp on tp.tournament_id = t.id and tp.user_id = p_user_id
    where t.id = v_user.active_tournament_id and t.status = 'running';
  end if;

  if v_tid is not null then
    update public.tournament_participants
    set balance = balance - p_amount, wagered = wagered + p_amount
    where tournament_id = v_tid and user_id = p_user_id and balance >= p_amount
    returning balance into v_new;
    return v_new;
  else
    update public.users
    set balance = balance - p_amount, wagered = wagered + p_amount
    where id = p_user_id and balance >= p_amount
    returning balance into v_new;
    return v_new;
  end if;
end;
$$;

-- Atomic chip transfer between friends
create or replace function public.transfer_chips(
  p_from_id text,
  p_to_id text,
  p_amount bigint,
  p_note text default null
) returns boolean
language plpgsql
as $$
declare
  v_rows integer;
begin
  if p_from_id = p_to_id or p_amount < 10 then return false; end if;
  update public.users set balance = balance - p_amount where id = p_from_id and balance >= p_amount and not is_banned;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return false; end if;
  update public.users set balance = balance + p_amount where id = p_to_id;
  insert into public.transfers (id, from_user_id, to_user_id, amount, note)
  values ('tr_' || substr(md5(random()::text), 1, 10), p_from_id, p_to_id, p_amount, p_note);
  return true;
end;
$$;

-- Explicit grants required by newer Supabase projects for anon/authenticated API access
grant usage on schema public to anon, authenticated;
grant all privileges on all tables in schema public to anon, authenticated;
grant all privileges on all sequences in schema public to anon, authenticated;
grant all privileges on all functions in schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
