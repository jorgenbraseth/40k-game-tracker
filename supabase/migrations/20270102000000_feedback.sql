-- In-app feedback: any signed-in user can send a message; only app admins can read them, plus
-- whoever holds the feedback access key (so the maintainer's coding assistant can read and triage
-- feedback without being given any other access to this database).
--
-- Everything here is additive, so released native builds are unaffected (CLAUDE.md).

-- Who runs the app. Deliberately not readable or writable through the API: rows are only ever
-- added by a migration or the SQL editor.
create table app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table app_admins enable row level security;
revoke all on app_admins from anon, authenticated;

-- The app's owner. Does nothing in a database without that account (local dev, CI).
insert into app_admins (user_id)
select id from auth.users where id = '255bf620-ddb5-4e30-810b-401cb3afa8dc';

create function is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from app_admins where user_id = auth.uid())
$$;

revoke execute on function is_app_admin() from public, anon;
grant execute on function is_app_admin() to authenticated;

create table feedback (
  id uuid primary key default gen_random_uuid(),
  -- To profiles rather than auth.users so the admin page can embed the display name. Cascades:
  -- deleting an account deletes what it sent.
  user_id uuid not null references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('bug', 'idea', 'other')),
  message text not null check (length(btrim(message)) between 1 and 4000),
  -- Context the app attaches by itself. Client-supplied, so as untrusted as the message.
  page text check (length(page) <= 500),
  app_version text check (length(app_version) <= 100),
  platform text check (length(platform) <= 20),
  status text not null default 'new' check (status in ('new', 'planned', 'done', 'dismissed')),
  note text check (length(note) <= 2000),
  updated_at timestamptz not null default now()
);

create index feedback_created_at_idx on feedback(created_at desc);
create index feedback_user_id_idx on feedback(user_id, created_at);

alter table feedback enable row level security;
revoke all on feedback from anon, authenticated;

create policy "app admins can read feedback" on feedback
  for select to authenticated using (is_app_admin());
grant select on feedback to authenticated;

create function submit_feedback(
  p_kind text,
  p_message text,
  p_page text default null,
  p_app_version text default null,
  p_platform text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in to send feedback';
  end if;
  -- One at a time per user, so parallel calls can't slip past the limit below.
  perform pg_advisory_xact_lock(hashtextextended('feedback:' || auth.uid()::text, 0));
  if (
    select count(*) from feedback where user_id = auth.uid() and created_at > now() - interval '1 day'
  ) >= 20 then
    raise exception 'that''s a lot of feedback for one day -- please try again tomorrow';
  end if;
  insert into feedback (user_id, kind, message, page, app_version, platform)
  values (auth.uid(), p_kind, btrim(p_message), left(p_page, 500), left(p_app_version, 100), left(p_platform, 20));
end;
$$;

revoke execute on function submit_feedback(text, text, text, text, text) from public, anon;
grant execute on function submit_feedback(text, text, text, text, text) to authenticated;

-- The access key ------------------------------------------------------------------------------
--
-- Sent as an X-Feedback-Key request header rather than an argument, so it can be stored where the
-- caller itself never sees it (a proxy adds the header). Only its hash is kept here. At most one
-- key exists; making a new one replaces it.

create table feedback_access_key (
  singleton boolean primary key default true check (singleton),
  key_hash bytea not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table feedback_access_key enable row level security;
revoke all on feedback_access_key from anon, authenticated;

create function has_feedback_key()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from feedback_access_key
    where key_hash = sha256(convert_to(
      nullif(current_setting('request.headers', true), '')::json ->> 'x-feedback-key', 'UTF8'))
  )
$$;

revoke execute on function has_feedback_key() from public, anon, authenticated;

-- Returns the key. This is the only time it can be seen.
create function create_feedback_key()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := 'fbk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not is_app_admin() then
    raise exception 'not allowed';
  end if;
  insert into feedback_access_key (key_hash) values (sha256(convert_to(v_key, 'UTF8')))
  on conflict (singleton) do update
  set key_hash = excluded.key_hash, created_at = now(), last_used_at = null;
  return v_key;
end;
$$;

create function revoke_feedback_key()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_app_admin() then
    raise exception 'not allowed';
  end if;
  delete from feedback_access_key where singleton;
end;
$$;

-- No row = no key. Never the hash.
create function feedback_key_info()
returns table (created_at timestamptz, last_used_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select k.created_at, k.last_used_at from feedback_access_key k where is_app_admin()
$$;

revoke execute on function create_feedback_key() from public, anon;
revoke execute on function revoke_feedback_key() from public, anon;
revoke execute on function feedback_key_info() from public, anon;
grant execute on function create_feedback_key() to authenticated;
grant execute on function revoke_feedback_key() to authenticated;
grant execute on function feedback_key_info() to authenticated;

-- What the key can do: read feedback, without who sent it, and triage it. Nothing else.
create function read_feedback(p_status text default null)
returns table (
  id uuid, created_at timestamptz, kind text, message text, page text,
  app_version text, platform text, status text, note text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not has_feedback_key() then
    raise exception 'missing or invalid feedback key';
  end if;
  update feedback_access_key set last_used_at = now() where singleton;
  return query
    select f.id, f.created_at, f.kind, f.message, f.page, f.app_version, f.platform, f.status, f.note
    from feedback f
    where p_status is null or f.status = p_status
    order by f.created_at desc
    limit 500;
end;
$$;

-- Shared by the admin page and the key.
create function triage_feedback(p_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (is_app_admin() or has_feedback_key()) then
    raise exception 'not allowed';
  end if;
  -- Checked here, not left to the table's constraints: their error text includes the whole row,
  -- sender included, which the key isn't meant to reveal.
  if p_status is null or p_status not in ('new', 'planned', 'done', 'dismissed') then
    raise exception 'unknown status';
  end if;
  update feedback
  set status = p_status, note = coalesce(left(nullif(btrim(p_note), ''), 2000), note), updated_at = now()
  where id = p_id;
  if not found then
    raise exception 'no such feedback';
  end if;
end;
$$;

revoke execute on function read_feedback(text) from public;
revoke execute on function triage_feedback(uuid, text, text) from public;
grant execute on function read_feedback(text) to anon, authenticated;
grant execute on function triage_feedback(uuid, text, text) to anon, authenticated;
