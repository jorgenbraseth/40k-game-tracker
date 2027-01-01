-- Tournament games can count on ladders. The organizer picks the ladders once for the whole event,
-- and each game is tagged (game_ladders, same as any other ladder game) when both of its players
-- are members. Players can still tag a tracked game themselves, as before.
--
-- A ladder only understands games, so a pairing that only has an entered score gets a completed
-- game made from it. That one is kept in its own column rather than in game_id, which means "the
-- game they tracked" and decides who may enter a result.
--
-- Everything here is additive, or replaces a function body behind the same signature.

create table tournament_ladders (
  tournament_id uuid not null references tournaments(id) on delete cascade,
  ladder_id uuid not null references ladders(id) on delete cascade,
  primary key (tournament_id, ladder_id)
);

create index tournament_ladders_ladder_id_idx on tournament_ladders(ladder_id);

alter table tournament_ladders enable row level security;
create policy "tournament ladders are readable by any signed-in user" on tournament_ladders
  for select to authenticated using (true);
revoke all on tournament_ladders from anon, authenticated;
grant select on tournament_ladders to authenticated;

alter table tournament_pairings add column ladder_game_id uuid unique references games(id) on delete set null;
comment on column tournament_pairings.ladder_game_id is
  'Completed game made from a score entered by hand, so the result can count on a ladder. Not the tracked game (game_id).';

-- Internal: brings one pairing's ladder tags in line with the tournament's ladders. Only ever adds
-- tags; set_tournament_ladders takes them off.
create function register_pairing_on_ladders(p_pairing_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p tournament_pairings;
  v_tracked_complete boolean;
  v_ladder_ids uuid[];
  v_game_id uuid;
  v_vp int;
  v_seat record;
begin
  select * into v_p from tournament_pairings where id = p_pairing_id;
  if v_p.is_bye or v_p.player1_id is null or v_p.player2_id is null then
    return;
  end if;

  select array_agg(tl.ladder_id) into v_ladder_ids
  from tournament_ladders tl
  join ladders l on l.id = tl.ladder_id and l.archived_at is null
  where tl.tournament_id = v_p.tournament_id
    and exists (select 1 from ladder_members where ladder_id = tl.ladder_id and user_id = v_p.player1_id)
    and exists (select 1 from ladder_members where ladder_id = tl.ladder_id and user_id = v_p.player2_id);
  v_ladder_ids := coalesce(v_ladder_ids, '{}');

  -- The tracked game is what counts, unless a score was entered because it never got finished.
  v_tracked_complete := exists (select 1 from games where id = v_p.game_id and status = 'complete');
  if v_p.game_id is not null and (v_tracked_complete or v_p.result is null) then
    insert into game_ladders (game_id, ladder_id) select v_p.game_id, unnest(v_ladder_ids)
    on conflict do nothing;
    return;
  end if;
  if v_p.result is null then
    return;
  end if;

  -- Move any tags off the unfinished game, so finishing it later can't count the same game twice.
  with moved as (delete from game_ladders where game_id = v_p.game_id returning ladder_id)
  select array(select unnest(v_ladder_ids) union select ladder_id from moved) into v_ladder_ids;
  if v_p.ladder_game_id is null and cardinality(v_ladder_ids) = 0 then
    return;
  end if;

  v_game_id := v_p.ladder_game_id;
  if v_game_id is null then
    v_game_id := create_game((select points_limit from tournaments where id = v_p.tournament_id));
    delete from game_players where game_id = v_game_id;
    insert into game_players (game_id, user_id, seat, faction_id, force_disposition_id, army_name, army_list_url)
    select v_game_id, l.user_id, case when l.user_id = v_p.player1_id then 1 else 2 end,
           l.faction_id, l.force_disposition_id, l.army_name, l.list_url
    from tournament_lists l
    where l.tournament_id = v_p.tournament_id and l.user_id in (v_p.player1_id, v_p.player2_id);
    update games set created_by = v_p.player1_id, ended_at = now(), is_retroactive = true where id = v_game_id;
    update tournament_pairings set ladder_game_id = v_game_id where id = p_pairing_id;
  end if;

  update games
  set status = 'complete',
      outcome = case v_p.result when 'player1' then 'seat_1' when 'player2' then 'seat_2' else 'draw' end
  where id = v_game_id;

  -- Same as log_completed_game: only the total is known, spread over rounds of at most 15. Those
  -- hold 90; the last 10 of a 100-point score is the painted army bonus.
  delete from round_scores where game_id = v_game_id;
  delete from secondary_scores where game_id = v_game_id;
  for v_seat in select id, seat from game_players where game_id = v_game_id loop
    v_vp := case v_seat.seat when 1 then v_p.player1_vp else v_p.player2_vp end;
    update game_players set painted_bonus = v_vp > 90 where id = v_seat.id;
    if v_vp > 90 then
      v_vp := v_vp - 10;
    end if;
    insert into round_scores (game_id, game_player_id, battle_round, primary_vp, updated_by)
    select v_game_id, v_seat.id, r, least(15, v_vp - (r - 1) * 15), auth.uid()
    from generate_series(1, 6) r where v_vp > (r - 1) * 15;
  end loop;

  insert into game_ladders (game_id, ladder_id) select v_game_id, unnest(v_ladder_ids)
  on conflict do nothing;
end;
$$;
revoke execute on function register_pairing_on_ladders(uuid) from public, anon, authenticated;

-- Allowed at any stage, finished included: it doesn't touch the event itself. Applies to the games
-- already played as well as the coming ones.
create function set_tournament_ladders(p_tournament_id uuid, p_ladder_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_removed uuid[];
begin
  perform lock_tournament(p_tournament_id, true);
  -- Same rule as tagging a game; a ladder that's already on the tournament may stay.
  if exists (
    select 1 from unnest(p_ladder_ids) as lid
    where not exists (select 1 from tournament_ladders where tournament_id = p_tournament_id and ladder_id = lid)
      and not exists (
        select 1 from ladder_members lm join ladders l on l.id = lm.ladder_id
        where lm.ladder_id = lid and lm.user_id = auth.uid() and l.archived_at is null
      )
  ) then
    raise exception 'not a member of one of those ladders';
  end if;

  with removed as (
    delete from tournament_ladders
    where tournament_id = p_tournament_id and not ladder_id = any (coalesce(p_ladder_ids, '{}'))
    returning ladder_id
  )
  select array_agg(ladder_id) into v_removed from removed;
  insert into tournament_ladders (tournament_id, ladder_id)
  select p_tournament_id, unnest(p_ladder_ids)
  on conflict do nothing;

  delete from game_ladders gl using tournament_pairings p
  where p.tournament_id = p_tournament_id and gl.game_id in (p.game_id, p.ladder_game_id)
    and gl.ladder_id = any (v_removed);
  perform register_pairing_on_ladders(id) from tournament_pairings where tournament_id = p_tournament_id;
  -- A game made only to carry a score to a ladder has no purpose once it's on none.
  delete from games g using tournament_pairings p
  where p.tournament_id = p_tournament_id and g.id = p.ladder_game_id
    and not exists (select 1 from game_ladders where game_id = g.id);
end;
$$;
grant execute on function set_tournament_ladders(uuid, uuid[]) to authenticated;

-- Hooked in as a trigger, so it covers every way a pairing gets a game or an entered result.
-- freeze_tournament_results also sets result, but only from a completed tracked game, which was
-- tagged when it started: re-tagging there would undo a player taking it off a ladder.
create function register_pairing_on_ladders_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.game_id is not null and new.game_id is distinct from old.game_id then
    perform register_pairing_on_ladders(new.id);
  elsif new.result is not null
    and (new.result, new.player1_vp, new.player2_vp) is distinct from (old.result, old.player1_vp, old.player2_vp)
    and not exists (select 1 from games where id = new.game_id and status = 'complete') then
    perform register_pairing_on_ladders(new.id);
  end if;
  return null;
end;
$$;

create trigger tournament_pairings_register_on_ladders
  after update of game_id, result, player1_vp, player2_vp on tournament_pairings
  for each row execute function register_pairing_on_ladders_trigger();

-- The list lock covers the games made from entered scores too.
create or replace function enforce_tournament_list_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.faction_id, new.force_disposition_id, new.army_name, new.army_list_url)
       is distinct from (old.faction_id, old.force_disposition_id, old.army_name, old.army_list_url)
     and exists (select 1 from tournament_pairings where new.game_id in (game_id, ladder_game_id)) then
    raise exception 'army lists are locked for the tournament';
  end if;
  return new;
end;
$$;
