-- Tournament organizer. Reintroduces tournaments (removed in 20260922010000_remove_tournaments.sql)
-- in a different shape: not a tag you put on games, but an event with a lifecycle.
--
--   sign-up  -> players join with an invite code (same as a ladder) and submit an army list
--   started  -> nobody can join any more and every list is locked; rounds are paired and played
--   finished -> results are frozen
--
-- Unlike most of this app, the rules here are enforced server-side rather than left to trust: the
-- whole point of a tournament is that the field and the lists can't change once it's under way.
-- All writes go through the security-definer functions below; the tables have no insert/update
-- grants at all (deleting a tournament is the one plain RLS-gated write, same as a ladder).
--
-- Pairings are computed client-side (src/lib/swiss.ts, unit-tested) and sent here by the
-- organizer, who is trusted to pair however they like -- they can also edit or hand-pick them.
-- What this file does check is that a round is well-formed: every active player exactly once, and
-- the previous round finished first.
--
-- Everything here is additive, so released native builds are unaffected (CLAUDE.md).

create table tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  invite_code text not null unique,
  points_limit int not null default 2000 check (points_limit > 0),
  planned_rounds int not null default 3 check (planned_rounds between 1 and 10),
  -- 'swiss': the app proposes each round's pairings. 'manual': the organizer picks them.
  pairing_mode text not null default 'swiss' check (pairing_mode in ('swiss', 'manual')),
  current_round int not null default 0,
  started_at timestamptz,
  finished_at timestamptz
);

create table tournament_players (
  tournament_id uuid not null references tournaments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  -- Public "has a list" flag; the list itself stays private until the start (see below).
  list_submitted_at timestamptz,
  -- Withdrew after the start: keeps their results, isn't paired any more.
  dropped_at timestamptz,
  primary key (tournament_id, user_id)
);

create index tournament_players_user_id_idx on tournament_players(user_id);

-- Its own table rather than columns on tournament_players, because it has a narrower audience:
-- RLS works per row, and who's playing is public while an unlocked list is not.
create table tournament_lists (
  tournament_id uuid not null,
  user_id uuid not null,
  faction_id uuid not null references factions(id),
  force_disposition_id uuid not null references force_dispositions(id),
  army_name text check (length(army_name) <= 100),
  list_text text check (length(list_text) <= 20000),
  list_url text check (length(list_url) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (tournament_id, user_id),
  foreign key (tournament_id, user_id) references tournament_players(tournament_id, user_id) on delete cascade,
  check (list_text is not null or list_url is not null)
);

create table tournament_pairings (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  round int not null check (round >= 1),
  table_number int not null check (table_number >= 1),
  player1_id uuid references auth.users(id) on delete set null,
  player2_id uuid references auth.users(id) on delete set null,
  -- Explicit rather than "player2_id is null", which could also mean a deleted account.
  is_bye boolean not null default false,
  -- The tracked game, if they play it in the app. Set null on delete: cancelling a game just means
  -- the pairing has no game yet.
  game_id uuid unique references games(id) on delete set null,
  -- The recorded result. Null until someone enters one directly, or until the round closes and the
  -- tracked game's result is copied in (freeze_tournament_results) -- before that, a linked game's
  -- live result is what counts. Once recorded, later edits to the game don't change the event.
  result text check (result in ('player1', 'player2', 'draw')),
  player1_vp int check (player1_vp between 0 and 100),
  player2_vp int check (player2_vp between 0 and 100),
  unique (tournament_id, round, table_number),
  check ((result is null) = (player1_vp is null) and (result is null) = (player2_vp is null))
);

alter table tournaments enable row level security;
alter table tournament_players enable row level security;
alter table tournament_lists enable row level security;
alter table tournament_pairings enable row level security;

create policy "tournaments are readable by any signed-in user" on tournaments
  for select to authenticated using (true);
create policy "the organizer can delete their own tournament" on tournaments
  for delete to authenticated using (created_by = auth.uid());
create policy "tournament players are readable by any signed-in user" on tournament_players
  for select to authenticated using (true);
create policy "tournament pairings are readable by any signed-in user" on tournament_pairings
  for select to authenticated using (true);
-- Nobody gets to tailor their list to someone else's: until lists lock, yours is visible only to
-- you and the organizer.
create policy "tournament lists are public once locked" on tournament_lists
  for select to authenticated using (
    user_id = auth.uid()
    or exists (
      select 1 from tournaments t
      where t.id = tournament_id and (t.started_at is not null or t.created_by = auth.uid())
    )
  );

-- Supabase's default privileges can hand new tables broad grants; start from none. invite_code is
-- left out of the select grant, same as ladders (20260325000000_ladder_invite_codes.sql).
revoke all on tournaments, tournament_players, tournament_lists, tournament_pairings from anon, authenticated;
grant select (id, name, created_by, created_at, points_limit, planned_rounds, pairing_mode, current_round,
              started_at, finished_at) on tournaments to authenticated;
grant delete on tournaments to authenticated;
grant select on tournament_players, tournament_lists, tournament_pairings to authenticated;

-- Internal helpers -- not callable by clients. ------------------------------------------------

-- Locks the tournament row, so sign-up, list changes, the start and round changes can't interleave.
create function lock_tournament(p_tournament_id uuid, p_organizer_only boolean)
returns tournaments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t tournaments;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  select * into v_t from tournaments where id = p_tournament_id for update;
  if v_t.id is null then
    raise exception 'tournament not found';
  end if;
  if p_organizer_only and v_t.created_by is distinct from auth.uid() then
    raise exception 'only the organizer can do that';
  end if;
  return v_t;
end;
$$;

create function unique_tournament_invite_code()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  for i in 1..10 loop
    v_code := generate_join_code();
    if not exists (select 1 from tournaments where invite_code = v_code) then
      return v_code;
    end if;
  end loop;
  raise exception 'could not generate a unique invite code, try again';
end;
$$;

-- Copies finished tracked games' results onto their pairings (see tournament_pairings.result).
create function freeze_tournament_results(p_tournament_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update tournament_pairings p
  set result = case g.outcome when 'seat_1' then 'player1' when 'seat_2' then 'player2' else 'draw' end,
      player1_vp = least(t1.total_vp, 100),
      player2_vp = least(t2.total_vp, 100)
  from games g
  join game_totals t1 on t1.game_id = g.id and t1.seat = 1
  join game_totals t2 on t2.game_id = g.id and t2.seat = 2
  where p.tournament_id = p_tournament_id and p.result is null
    and g.id = p.game_id and g.status = 'complete' and g.outcome is not null
$$;

create function tournament_round_is_complete(p_tournament_id uuid, p_round int)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from tournament_pairings
    where tournament_id = p_tournament_id and round = p_round and not is_bye and result is null
  )
$$;

revoke execute on function lock_tournament(uuid, boolean) from public, anon, authenticated;
revoke execute on function unique_tournament_invite_code() from public, anon, authenticated;
revoke execute on function freeze_tournament_results(uuid) from public, anon, authenticated;
revoke execute on function tournament_round_is_complete(uuid, int) from public, anon, authenticated;

-- Creating, inviting, joining -----------------------------------------------------------------

create function create_tournament(
  p_name text,
  p_points_limit int default 2000,
  p_planned_rounds int default 3,
  p_pairing_mode text default 'swiss',
  p_organizer_plays boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'tournament name required';
  end if;

  insert into tournaments (name, created_by, invite_code, points_limit, planned_rounds, pairing_mode)
  values (btrim(p_name), auth.uid(), unique_tournament_invite_code(), p_points_limit, p_planned_rounds, p_pairing_mode)
  returning id into v_id;

  if p_organizer_plays then
    insert into tournament_players (tournament_id, user_id) values (v_id, auth.uid());
  end if;
  return v_id;
end;
$$;

create function update_tournament(
  p_tournament_id uuid,
  p_name text,
  p_points_limit int,
  p_planned_rounds int,
  p_pairing_mode text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (lock_tournament(p_tournament_id, true)).started_at is not null then
    raise exception 'the tournament has started, so its settings are locked';
  end if;
  update tournaments
  set name = btrim(p_name), points_limit = p_points_limit, planned_rounds = p_planned_rounds,
      pairing_mode = p_pairing_mode
  where id = p_tournament_id;
end;
$$;

create function get_tournament_invite_code(p_tournament_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  select invite_code into v_code from tournaments t
  where t.id = p_tournament_id and (
    t.created_by = auth.uid()
    or exists (select 1 from tournament_players where tournament_id = t.id and user_id = auth.uid())
  );
  if v_code is null then
    raise exception 'not in this tournament';
  end if;
  return v_code;
end;
$$;

create function regenerate_tournament_invite_code(p_tournament_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  perform lock_tournament(p_tournament_id, true);
  v_code := unique_tournament_invite_code();
  update tournaments set invite_code = v_code where id = p_tournament_id;
  return v_code;
end;
$$;

create function join_tournament_by_invite_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  select id into v_id from tournaments where invite_code = upper(btrim(p_code));
  if v_id is null then
    raise exception 'invalid invite code';
  end if;
  -- Already in: re-opening the link just takes you back to the tournament, started or not.
  if exists (select 1 from tournament_players where tournament_id = v_id and user_id = auth.uid()) then
    return v_id;
  end if;
  if (lock_tournament(v_id, false)).started_at is not null then
    raise exception 'this tournament has already started, so nobody can join any more';
  end if;
  insert into tournament_players (tournament_id, user_id) values (v_id, auth.uid())
  on conflict do nothing;
  return v_id;
end;
$$;

-- Lists ---------------------------------------------------------------------------------------

create function submit_tournament_list(
  p_tournament_id uuid,
  p_faction_id uuid,
  p_force_disposition_id uuid,
  p_army_name text default null,
  p_list_text text default null,
  p_list_url text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_text text := nullif(btrim(p_list_text), '');
  v_url text := nullif(btrim(p_list_url), '');
begin
  if (lock_tournament(p_tournament_id, false)).started_at is not null then
    raise exception 'the tournament has started, so army lists are locked';
  end if;
  if not exists (
    select 1 from tournament_players where tournament_id = p_tournament_id and user_id = auth.uid()
  ) then
    raise exception 'join the tournament before submitting a list';
  end if;
  if p_faction_id is null or p_force_disposition_id is null then
    raise exception 'pick a faction and a Force Disposition';
  end if;
  if v_text is null and v_url is null then
    raise exception 'paste your army list, or link to it';
  end if;
  if v_url is not null and v_url !~* '^https?://' then
    raise exception 'the list link must start with http:// or https://';
  end if;

  insert into tournament_lists (tournament_id, user_id, faction_id, force_disposition_id, army_name, list_text, list_url)
  values (p_tournament_id, auth.uid(), p_faction_id, p_force_disposition_id,
          nullif(btrim(p_army_name), ''), v_text, v_url)
  on conflict (tournament_id, user_id) do update
  set faction_id = excluded.faction_id, force_disposition_id = excluded.force_disposition_id,
      army_name = excluded.army_name, list_text = excluded.list_text, list_url = excluded.list_url,
      updated_at = now();

  update tournament_players set list_submitted_at = now()
  where tournament_id = p_tournament_id and user_id = auth.uid();
end;
$$;

-- Leaving, or being removed by the organizer. Before the start it's as if they never joined; after
-- it they're marked as dropped, so their played rounds still count for their opponents.
create function withdraw_tournament_player(p_tournament_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t tournaments := lock_tournament(p_tournament_id, false);
begin
  if p_user_id is distinct from auth.uid() and v_t.created_by is distinct from auth.uid() then
    raise exception 'only the organizer can remove another player';
  end if;
  if v_t.finished_at is not null then
    raise exception 'this tournament is finished';
  end if;
  if v_t.started_at is null then
    delete from tournament_players where tournament_id = p_tournament_id and user_id = p_user_id;
  else
    update tournament_players set dropped_at = coalesce(dropped_at, now())
    where tournament_id = p_tournament_id and user_id = p_user_id;
  end if;
end;
$$;

-- Undo for a drop made by mistake. Not a way in for new players: it only touches someone who was
-- already in the field (and whose list is therefore already locked).
create function reinstate_tournament_player(p_tournament_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (lock_tournament(p_tournament_id, true)).finished_at is not null then
    raise exception 'this tournament is finished';
  end if;
  update tournament_players set dropped_at = null
  where tournament_id = p_tournament_id and user_id = p_user_id;
end;
$$;

-- Running it ----------------------------------------------------------------------------------

create function start_tournament(p_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (lock_tournament(p_tournament_id, true)).started_at is not null then
    raise exception 'this tournament has already started';
  end if;
  if (select count(*) from tournament_players where tournament_id = p_tournament_id) < 2 then
    raise exception 'a tournament needs at least 2 players';
  end if;
  if exists (
    select 1 from tournament_players where tournament_id = p_tournament_id and list_submitted_at is null
  ) then
    raise exception 'every player needs to submit an army list first';
  end if;
  update tournaments set started_at = now() where id = p_tournament_id;
end;
$$;

-- p_pairings: [{"player1": uuid, "player2": uuid | null}, ...] in table order; null = bye.
-- p_round guards against a double tap (or a stale second device) pairing two rounds.
create function start_tournament_round(p_tournament_id uuid, p_round int, p_pairings jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t tournaments := lock_tournament(p_tournament_id, true);
  v_paired uuid[];
  v_active uuid[];
begin
  if v_t.started_at is null then
    raise exception 'start the tournament before pairing a round';
  end if;
  if v_t.finished_at is not null then
    raise exception 'this tournament is finished';
  end if;
  if p_round is distinct from v_t.current_round + 1 then
    raise exception 'that round has already been paired';
  end if;
  if p_round > v_t.planned_rounds then
    raise exception 'all planned rounds have been played';
  end if;

  perform freeze_tournament_results(p_tournament_id);
  if not tournament_round_is_complete(p_tournament_id, v_t.current_round) then
    raise exception 'every game in the current round needs a result first';
  end if;

  select array_agg(id order by id) into v_paired
  from (
    select (e ->> 'player1')::uuid as id from jsonb_array_elements(p_pairings) e
    union all
    select (e ->> 'player2')::uuid from jsonb_array_elements(p_pairings) e where e ->> 'player2' is not null
  ) s;
  select array_agg(user_id order by user_id) into v_active
  from tournament_players where tournament_id = p_tournament_id and dropped_at is null;

  if coalesce(cardinality(v_active), 0) < 2 then
    raise exception 'at least 2 active players are needed for another round';
  end if;
  if v_paired is distinct from v_active then
    raise exception 'every active player must be paired exactly once';
  end if;
  if (select count(*) from jsonb_array_elements(p_pairings) e where e ->> 'player2' is null) > 1 then
    raise exception 'only one player can have a bye';
  end if;

  insert into tournament_pairings (tournament_id, round, table_number, player1_id, player2_id, is_bye)
  select p_tournament_id, p_round, ord, (e ->> 'player1')::uuid, (e ->> 'player2')::uuid, e ->> 'player2' is null
  from jsonb_array_elements(p_pairings) with ordinality as x(e, ord);

  update tournaments set current_round = p_round where id = p_tournament_id;
end;
$$;

-- Takes back the current round's pairings, as long as nobody has started playing them.
create function cancel_tournament_round(p_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t tournaments := lock_tournament(p_tournament_id, true);
begin
  if v_t.finished_at is not null then
    raise exception 'this tournament is finished';
  end if;
  if v_t.current_round = 0 then
    raise exception 'no round has been paired yet';
  end if;
  if exists (
    select 1 from tournament_pairings
    where tournament_id = p_tournament_id and round = v_t.current_round
      and (game_id is not null or result is not null)
  ) then
    raise exception 'games in this round have already started';
  end if;
  delete from tournament_pairings where tournament_id = p_tournament_id and round = v_t.current_round;
  update tournaments set current_round = current_round - 1 where id = p_tournament_id;
end;
$$;

-- Opens the pairing's game in the normal tracker: both players already seated, with the faction,
-- Force Disposition and list they locked in. Either player can call it; the second gets the same game.
create function start_tournament_game(p_pairing_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p tournament_pairings;
  v_t tournaments;
  v_game_id uuid;
begin
  select * into v_p from tournament_pairings where id = p_pairing_id;
  if v_p.id is null then
    raise exception 'pairing not found';
  end if;
  v_t := lock_tournament(v_p.tournament_id, false);
  -- Re-read under the lock, in case the opponent just started it.
  select * into v_p from tournament_pairings where id = p_pairing_id;
  if v_p.id is null then
    raise exception 'pairing not found';
  end if;
  if auth.uid() is distinct from v_p.player1_id and auth.uid() is distinct from v_p.player2_id then
    raise exception 'only the two players can start this game';
  end if;
  if v_p.game_id is not null then
    return v_p.game_id;
  end if;
  if v_p.is_bye or v_p.player1_id is null or v_p.player2_id is null then
    raise exception 'there is no opponent to play';
  end if;
  if v_p.result is not null or v_t.finished_at is not null then
    raise exception 'this game already has a result';
  end if;

  v_game_id := create_game(v_t.points_limit);
  delete from game_players where game_id = v_game_id;
  insert into game_players (game_id, user_id, seat, faction_id, force_disposition_id, army_name, army_list_url)
  select v_game_id, l.user_id, case when l.user_id = v_p.player1_id then 1 else 2 end,
         l.faction_id, l.force_disposition_id, l.army_name, l.list_url
  from tournament_lists l
  where l.tournament_id = v_t.id and l.user_id in (v_p.player1_id, v_p.player2_id);
  perform resolve_game_mission(v_game_id);

  update tournament_pairings set game_id = v_game_id where id = p_pairing_id;
  return v_game_id;
end;
$$;

-- Enters a final score directly, for a game not tracked here, a concession or a correction. The
-- organizer can always do it; a player only while there's no result and no game being tracked, so
-- nobody can overwrite a result they don't like.
create function report_tournament_result(p_pairing_id uuid, p_player1_vp int, p_player2_vp int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p tournament_pairings;
  v_t tournaments;
begin
  select * into v_p from tournament_pairings where id = p_pairing_id;
  if v_p.id is null then
    raise exception 'pairing not found';
  end if;
  v_t := lock_tournament(v_p.tournament_id, false);
  select * into v_p from tournament_pairings where id = p_pairing_id;
  if v_p.id is null then
    raise exception 'pairing not found';
  end if;
  if v_t.finished_at is not null then
    raise exception 'this tournament is finished';
  end if;
  if v_p.is_bye then
    raise exception 'a bye has no score';
  end if;
  if v_t.created_by is distinct from auth.uid() then
    if auth.uid() is distinct from v_p.player1_id and auth.uid() is distinct from v_p.player2_id then
      raise exception 'only the two players or the organizer can enter this result';
    end if;
    if v_p.result is not null then
      raise exception 'this game already has a result -- ask the organizer to correct it';
    end if;
    if exists (select 1 from games where id = v_p.game_id and status <> 'abandoned') then
      raise exception 'this game is being tracked -- finish it there, or ask the organizer';
    end if;
  end if;
  if p_player1_vp is null or p_player2_vp is null
     or p_player1_vp not between 0 and 100 or p_player2_vp not between 0 and 100 then
    raise exception 'scores must be between 0 and 100';
  end if;

  update tournament_pairings
  set player1_vp = p_player1_vp, player2_vp = p_player2_vp,
      result = case when p_player1_vp > p_player2_vp then 'player1'
                    when p_player2_vp > p_player1_vp then 'player2' else 'draw' end
  where id = p_pairing_id;
end;
$$;

-- Ending the event freezes the results; reopening is there to fix a mistake.
create function set_tournament_finished(p_tournament_id uuid, p_finished boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t tournaments := lock_tournament(p_tournament_id, true);
begin
  if v_t.started_at is null then
    raise exception 'this tournament has not started';
  end if;
  if p_finished then
    perform freeze_tournament_results(p_tournament_id);
    if not tournament_round_is_complete(p_tournament_id, v_t.current_round) then
      raise exception 'every game in the current round needs a result first';
    end if;
  end if;
  update tournaments set finished_at = case when p_finished then now() end where id = p_tournament_id;
end;
$$;

-- The list lock has to hold inside the tracked game too: these are the seat fields that came from
-- the locked list. Everything else about the game stays editable as usual.
create function enforce_tournament_list_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.faction_id, new.force_disposition_id, new.army_name, new.army_list_url)
       is distinct from (old.faction_id, old.force_disposition_id, old.army_name, old.army_list_url)
     and exists (select 1 from tournament_pairings where game_id = new.game_id) then
    raise exception 'army lists are locked for the tournament';
  end if;
  return new;
end;
$$;

create trigger game_players_tournament_list_lock
  before update on game_players
  for each row execute function enforce_tournament_list_lock();

grant execute on function create_tournament(text, int, int, text, boolean) to authenticated;
grant execute on function update_tournament(uuid, text, int, int, text) to authenticated;
grant execute on function get_tournament_invite_code(uuid) to authenticated;
grant execute on function regenerate_tournament_invite_code(uuid) to authenticated;
grant execute on function join_tournament_by_invite_code(text) to authenticated;
grant execute on function submit_tournament_list(uuid, uuid, uuid, text, text, text) to authenticated;
grant execute on function withdraw_tournament_player(uuid, uuid) to authenticated;
grant execute on function reinstate_tournament_player(uuid, uuid) to authenticated;
grant execute on function start_tournament(uuid) to authenticated;
grant execute on function start_tournament_round(uuid, int, jsonb) to authenticated;
grant execute on function cancel_tournament_round(uuid) to authenticated;
grant execute on function start_tournament_game(uuid) to authenticated;
grant execute on function report_tournament_result(uuid, int, int) to authenticated;
grant execute on function set_tournament_finished(uuid, boolean) to authenticated;
