create extension if not exists pgcrypto;

create table if not exists couples (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  created_at timestamptz default now()
);

create table if not exists devices (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  role text check (role in ('a','b')) not null,
  name text,
  push_subscription jsonb,
  created_at timestamptz default now()
);

create table if not exists memories (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  author_device uuid references devices(id),
  lat double precision not null,
  lng double precision not null,
  place_name text,
  note text,
  song text,
  photo_url text,
  created_at timestamptz default now()
);

create table if not exists missions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  requested_by uuid references devices(id),
  assigned_to uuid references devices(id),
  lat double precision not null,
  lng double precision not null,
  place_name text,
  title text not null,
  note text,
  icon text default 'star',
  status text default 'pending' check (status in ('pending','completed')),
  created_at timestamptz default now(),
  completed_at timestamptz
);

create table if not exists dates (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  created_by uuid references devices(id) on delete set null,
  lat double precision not null,
  lng double precision not null,
  place_name text,
  title text not null,
  icon text,
  note text,
  starts_at timestamptz not null,
  status text default 'pending' check (status in ('pending','accepted','declined')),
  created_at timestamptz default now()
);

create table if not exists snaps (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  sender uuid references devices(id) on delete set null,
  kind text not null check (kind in ('photo','text')),
  photo_url text,
  body text,
  day text not null,
  viewed_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists wishes (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  created_by uuid references devices(id) on delete set null,
  lat double precision not null,
  lng double precision not null,
  place_name text,
  cat text,
  note text,
  done_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists streak_days (
  couple_id uuid references couples(id) on delete cascade,
  day text not null,
  device_id uuid not null,
  created_at timestamptz default now(),
  primary key (couple_id, day, device_id)
);

alter table couples add column if not exists explore_mode boolean;

create table if not exists pets (
  couple_id uuid primary key references couples(id) on delete cascade,
  name text not null default 'Brasita' check (char_length(name) between 1 and 20),
  color text not null default 'coral' check (color in ('coral','rosa','lila','menta','cielo','sol')),
  accessory text check (accessory is null or accessory in ('mono','lentes','bufanda','flor','gorro','corona')),
  created_by uuid references devices(id) on delete set null,
  created_at timestamptz default now()
);

create table if not exists pet_care (
  couple_id uuid references couples(id) on delete cascade,
  day text not null check (day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  device_id uuid not null references devices(id) on delete cascade,
  kind text not null check (kind in ('feed','play')),
  pushed_at timestamptz,
  created_at timestamptz default now(),
  primary key (couple_id, day, device_id, kind)
);

alter table devices add column if not exists last_pet text;

alter table pets drop constraint if exists pets_accessory_check;
alter table pets add constraint pets_accessory_check check (accessory is null or accessory ~ '^[a-z0-9:,-]{1,240}$');

create table if not exists pet_items (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  image text not null check (image ~ '^data:image/(png|webp);base64,' and char_length(image) <= 180000),
  created_by uuid references devices(id) on delete set null,
  created_at timestamptz default now()
);

create index if not exists pet_items_couple_idx on pet_items (couple_id, created_at);

create or replace function public.pet_items_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from pet_items where couple_id = new.couple_id) >= 24 then
    raise exception 'pet_items_limit' using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists pet_items_limit on pet_items;
create trigger pet_items_limit before insert on pet_items for each row execute function public.pet_items_limit();

alter table pets enable row level security;
alter table pet_care enable row level security;
alter table pet_items enable row level security;

create table if not exists gifts (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  from_device uuid references devices(id) on delete set null,
  to_device uuid not null references devices(id) on delete cascade,
  source text not null check (source in ('box','nfc')),
  sticker text check (sticker is null or sticker ~ '^[a-z]{2,16}$'),
  holo boolean not null default false,
  note text check (note is null or char_length(note) <= 80),
  pushed_at timestamptz,
  opened_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists gifts_couple_idx on gifts(couple_id);
create index if not exists gifts_from_idx on gifts(from_device) where source = 'box';
alter table gifts drop constraint if exists gifts_source_check;
alter table gifts add constraint gifts_source_check check (source in ('box','nfc','send','admin'));
create index if not exists gifts_sent_idx on gifts(from_device, created_at) where source = 'send';
alter table gifts add column if not exists lat double precision;
alter table gifts add column if not exists lng double precision;
alter table gifts add column if not exists place_name text;
alter table gifts drop constraint if exists gifts_place_check;
alter table gifts add constraint gifts_place_check check (
  (lat is null and lng is null) or (lat between -90 and 90 and lng between -180 and 180)
);
alter table gifts drop constraint if exists gifts_place_name_check;
alter table gifts add constraint gifts_place_name_check check (place_name is null or char_length(place_name) <= 120);
alter table memories add column if not exists gift text;
alter table wishes add column if not exists gift text;
alter table dates add column if not exists gift text;
alter table memories drop constraint if exists memories_gift_check;
alter table memories add constraint memories_gift_check check (gift is null or gift ~ '^[a-z]{2,16}$');
alter table wishes drop constraint if exists wishes_gift_check;
alter table wishes add constraint wishes_gift_check check (gift is null or gift ~ '^[a-z]{2,16}$');
alter table dates drop constraint if exists dates_gift_check;
alter table dates add constraint dates_gift_check check (gift is null or gift ~ '^[a-z]{2,16}$');
alter table gifts enable row level security;

create table if not exists gift_codes (
  code text primary key check (code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  sticker text check (sticker is null or sticker ~ '^[a-z]{2,16}$'),
  batch text check (batch is null or char_length(batch) <= 60),
  created_at timestamptz default now(),
  redeemed_at timestamptz,
  redeemed_couple uuid references couples(id) on delete set null,
  gift_id uuid references gifts(id) on delete set null
);
create index if not exists gift_codes_batch_idx on gift_codes(batch);
alter table gift_codes enable row level security;

create table if not exists gift_attempts (
  id bigserial primary key,
  user_id uuid not null,
  at timestamptz default now()
);
create index if not exists gift_attempts_user_idx on gift_attempts(user_id, at);
alter table gift_attempts enable row level security;
alter table couples add column if not exists last_onthisday text;
alter table devices add column if not exists tz text;
alter table devices add column if not exists morning_at text;
alter table devices add column if not exists night_at text;
alter table devices add column if not exists last_morning text;
alter table devices add column if not exists last_night text;
alter table memories add column if not exists cat text;
alter table memories add column if not exists voice_url text;
alter table memories add column if not exists video_url text;
alter table memories add column if not exists video_poster text;
alter table dates add column if not exists cat text;
alter table snaps add column if not exists voice_url text;
alter table snaps add column if not exists reaction text;
alter table missions drop constraint if exists missions_status_check;
alter table missions add constraint missions_status_check check (status in ('pending','review','completed'));
alter table snaps add column if not exists reply_to uuid;
alter table snaps drop constraint if exists snaps_kind_check;
alter table snaps add constraint snaps_kind_check check (kind in ('photo','text','voice','sticker'));
alter table snaps drop constraint if exists snaps_sticker_check;
alter table snaps add constraint snaps_sticker_check check (kind <> 'sticker' or body ~ '^[a-z]{2,16}$');

create table if not exists locations (
  device_id uuid primary key references devices(id) on delete cascade,
  couple_id uuid references couples(id) on delete cascade,
  lat double precision,
  lng double precision,
  accuracy double precision,
  sharing boolean default false,
  updated_at timestamptz default now()
);

create table if not exists presence (
  device_id uuid primary key references devices(id) on delete cascade,
  active_at timestamptz
);

create or replace function presence_stamp() returns trigger language plpgsql as $$
begin
  if new.active_at is not null then
    new.active_at := now();
  end if;
  return new;
end $$;

drop trigger if exists presence_stamp on presence;
create trigger presence_stamp before insert or update on presence for each row execute function presence_stamp();

alter table couples enable row level security;
alter table devices enable row level security;
alter table memories enable row level security;
alter table missions enable row level security;
alter table dates enable row level security;
alter table snaps enable row level security;
alter table streak_days enable row level security;
alter table wishes enable row level security;
alter table locations enable row level security;
alter table presence enable row level security;

create table if not exists special_days (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  created_by uuid references devices(id) on delete set null,
  kind text not null check (kind in ('together','birthday','custom')),
  title text check (title is null or char_length(title) <= 60),
  person uuid references devices(id) on delete set null,
  day date not null,
  last_notice text,
  created_at timestamptz default now()
);
create unique index if not exists special_days_together_idx on special_days(couple_id) where kind = 'together';
create index if not exists special_days_couple_idx on special_days(couple_id);
alter table special_days enable row level security;

create table if not exists capsules (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid references couples(id) on delete cascade,
  created_by uuid references devices(id) on delete set null,
  title text not null check (char_length(title) between 1 and 80),
  open_at timestamptz not null,
  has_photo boolean default false,
  opened_at timestamptz,
  announced boolean default false,
  notified boolean default false,
  created_at timestamptz default now()
);
create index if not exists capsules_couple_idx on capsules(couple_id);
alter table capsules enable row level security;

create table if not exists capsule_contents (
  capsule_id uuid primary key references capsules(id) on delete cascade,
  body text check (body is null or char_length(body) <= 4000),
  photo_url text,
  created_at timestamptz default now()
);
alter table capsule_contents enable row level security;

create or replace function public.capsule_file_open(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from capsules c
    where c.id::text = substring(regexp_replace(p_name, '^.*/', '') from 5 for 36)
      and c.couple_id::text = split_part(p_name, '/', 1)
      and c.open_at <= now()
  )
$$;
revoke all on function public.capsule_file_open(text) from public, anon;
grant execute on function public.capsule_file_open(text) to authenticated;

create table if not exists app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz default now()
);
alter table app_settings enable row level security;
revoke all on app_settings from anon, authenticated;
insert into app_settings (key, value) values ('default_storage_mb', '250') on conflict (key) do nothing;

alter table couples add column if not exists storage_limit_mb integer check (storage_limit_mb is null or storage_limit_mb >= 0);

create or replace function public.couple_storage_limit_bytes(cid uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select case when mb is null or mb <= 0 then null else mb::bigint * 1048576 end
  from (
    select coalesce(
      (select storage_limit_mb from couples where id = cid),
      (select (value #>> '{}')::int from app_settings where key = 'default_storage_mb'),
      0
    ) as mb
  ) s
$$;

create or replace function public.couple_storage_used(cid uuid) returns bigint
language sql stable security definer set search_path = public, storage as $$
  select coalesce(sum(coalesce((metadata->>'size')::bigint, 0)), 0)::bigint
  from storage.objects
  where bucket_id = 'memories' and name like cid::text || '/%'
$$;

create or replace function public.couple_storage_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path = public, storage as $$
declare
  cid uuid;
  lim bigint;
begin
  begin
    cid := split_part(p_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  lim := public.couple_storage_limit_bytes(cid);
  return lim is null or public.couple_storage_used(cid) < lim;
end $$;

revoke all on function public.couple_storage_limit_bytes(uuid) from public, anon, authenticated;
revoke all on function public.couple_storage_used(uuid) from public, anon, authenticated;
revoke all on function public.couple_storage_ok(text) from public, anon;
grant execute on function public.couple_storage_ok(text) to authenticated;

alter table devices add column if not exists user_id uuid references auth.users(id) on delete set null;
create index if not exists devices_user_id_idx on devices(user_id);
create index if not exists devices_couple_id_idx on devices(couple_id);

create table if not exists pair_attempts (
  id bigserial primary key,
  user_id uuid not null,
  at timestamptz default now()
);
create index if not exists pair_attempts_user_idx on pair_attempts(user_id, at);
alter table pair_attempts enable row level security;

create or replace function public.my_couple_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select couple_id from devices where user_id = auth.uid() and couple_id is not null
$$;

create or replace function public.my_device_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from devices where user_id = auth.uid()
$$;

create or replace function public.new_pair_code() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea;
  out text;
begin
  loop
    bytes := gen_random_bytes(6);
    out := '';
    for i in 0..5 loop
      out := out || substr(chars, (get_byte(bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from couples where code = out);
  end loop;
  return out;
end $$;

create or replace function public.create_couple(p_name text default null) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  c couples;
  d uuid;
begin
  if uid is null then raise exception 'no_session'; end if;
  if (select count(*) from devices where user_id = uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many';
  end if;
  insert into couples (code) values (new_pair_code()) returning * into c;
  insert into devices (couple_id, role, name, user_id)
  values (c.id, 'a', nullif(left(trim(coalesce(p_name, '')), 40), ''), uid)
  returning id into d;
  return json_build_object('couple_id', c.id, 'device_id', d, 'code', c.code);
end $$;

create or replace function public.join_couple(p_code text, p_name text default null) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  c couples;
  d uuid;
begin
  if uid is null then raise exception 'no_session'; end if;
  if (select count(*) from pair_attempts where user_id = uid and at > now() - interval '15 minutes') >= 8 then
    return json_build_object('error', 'too_many');
  end if;
  select * into c from couples where code = upper(trim(coalesce(p_code, '')));
  if c.id is null then
    insert into pair_attempts (user_id) values (uid);
    delete from pair_attempts where at < now() - interval '1 day';
    return json_build_object('error', 'not_found');
  end if;
  perform 1 from couples where id = c.id for update;
  if (select count(*) from devices where couple_id = c.id) >= 2 then
    return json_build_object('error', 'full');
  end if;
  insert into devices (couple_id, role, name, user_id)
  values (c.id, 'b', nullif(left(trim(coalesce(p_name, '')), 40), ''), uid)
  returning id into d;
  return json_build_object('couple_id', c.id, 'device_id', d, 'code', c.code);
end $$;

create or replace function public.claim_device(p_device uuid) returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  owner uuid;
  found_id uuid;
begin
  if uid is null then raise exception 'no_session'; end if;
  select id, user_id into found_id, owner from devices where id = p_device;
  if found_id is null then return 'missing'; end if;
  if owner is null then
    update devices set user_id = uid where id = p_device and user_id is null;
    return 'ok';
  end if;
  if owner = uid then return 'ok'; end if;
  return 'taken';
end $$;

create or replace function public.unlink_couple() returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid;
begin
  if uid is null then raise exception 'no_session'; end if;
  select couple_id into cid from devices where user_id = uid and couple_id is not null limit 1;
  if cid is null then return; end if;
  delete from couples where id = cid;
end $$;

revoke all on function public.my_couple_ids() from public;
revoke all on function public.my_device_ids() from public;
revoke all on function public.new_pair_code() from public, anon, authenticated;
revoke all on function public.create_couple(text) from public, anon;
revoke all on function public.join_couple(text, text) from public, anon;
revoke all on function public.claim_device(uuid) from public, anon;
revoke all on function public.unlink_couple() from public, anon;
grant execute on function public.my_couple_ids() to authenticated;
grant execute on function public.my_device_ids() to authenticated;
grant execute on function public.create_couple(text) to authenticated;
grant execute on function public.join_couple(text, text) to authenticated;
grant execute on function public.claim_device(uuid) to authenticated;
grant execute on function public.unlink_couple() to authenticated;

create or replace function public.my_storage() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('used', public.couple_storage_used(c), 'limit', public.couple_storage_limit_bytes(c))
  from public.my_couple_ids() as c
  limit 1
$$;

revoke all on function public.my_storage() from public, anon;
grant execute on function public.my_storage() to authenticated;

alter table devices add column if not exists dl_request_at timestamptz;
alter table devices add column if not exists dl_until timestamptz;
alter table devices add column if not exists dl_answer text;
alter table devices add column if not exists dl_answer_at timestamptz;
alter table devices add column if not exists dl_pushed_at timestamptz;

create or replace function public.request_download() returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  t timestamptz := now();
begin
  update devices set dl_request_at = t, dl_answer = null, dl_answer_at = null
  where id in (select public.my_device_ids())
    and (dl_until is null or dl_until < now());
  if not found then return null; end if;
  return t;
end $$;

create or replace function public.cancel_download() returns void
language sql volatile security definer set search_path = public as $$
  update devices set dl_request_at = null, dl_until = null
  where id in (select public.my_device_ids());
$$;

create or replace function public.answer_download(p_allow boolean, p_hours integer default 24) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  n integer;
begin
  update devices d set
    dl_until = case when p_allow then (case when coalesce(p_hours, 0) <= 0 then timestamptz '2999-01-01' else now() + make_interval(hours => least(p_hours, 720)) end) else null end,
    dl_request_at = null,
    dl_answer = case when p_allow then 'yes' else 'no' end,
    dl_answer_at = now()
  where d.couple_id in (select public.my_couple_ids())
    and d.id not in (select public.my_device_ids())
    and d.dl_request_at is not null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.revoke_download() returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  n integer;
begin
  update devices d set dl_until = null, dl_request_at = null, dl_answer = 'revoked', dl_answer_at = now()
  where d.couple_id in (select public.my_couple_ids())
    and d.id not in (select public.my_device_ids())
    and (d.dl_until is not null or d.dl_request_at is not null);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.request_download() from public, anon;
revoke all on function public.cancel_download() from public, anon;
revoke all on function public.answer_download(boolean, integer) from public, anon;
revoke all on function public.revoke_download() from public, anon;
grant execute on function public.request_download() to authenticated;
grant execute on function public.cancel_download() to authenticated;
grant execute on function public.answer_download(boolean, integer) to authenticated;
grant execute on function public.revoke_download() to authenticated;

drop function if exists public.send_gift(text);
drop function if exists public.gift_boxes(uuid);

create or replace function public.gift_catalog() returns table(key text, streak integer)
language sql immutable set search_path = public as $$
  values ('corazon', 3), ('helado', 5), ('rosa', 7), ('carta', 10), ('palomitas', 12), ('regalo', 14), ('taza', 17),
         ('pastel', 21), ('ramo', 30), ('tacos', 35), ('globos', 40), ('champana', 45), ('sushi', 50),
         ('boleto', 55), ('anillo', 60), ('lunita', 75), ('fuegos', 90), ('diamante', 100), ('avion', 120),
         ('osito', 150), ('estrella', 180), ('pato', 200), ('gatito', 250), ('perrito', 300), ('conejo', 365),
         ('panda', 450), ('zorrito', 500)
$$;

create or replace function public.random_sticker() returns text
language sql volatile set search_path = public as $$
  select c.key from public.gift_catalog() c order by random() limit 1
$$;

drop function if exists public.sticker_weights();

create or replace function public.couple_best_streak(p_couple uuid) returns integer
language sql stable security definer set search_path = public as $$
  with f as (
    select day::date as d from streak_days
    where couple_id = p_couple and day ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
    group by day having count(distinct device_id) >= 2
  ), g as (
    select d - (row_number() over (order by d))::integer as k from f
  )
  select coalesce(max(n), 0)::integer from (select count(*) as n from g group by k) x
$$;

create or replace function public.gift_owned(p_couple uuid, p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.gift_catalog() c
    where c.key = p_key and c.streak <= public.couple_best_streak(p_couple)
  ) or exists (
    select 1 from gifts g
    where g.couple_id = p_couple and g.sticker = p_key and g.source in ('nfc', 'box', 'admin')
  )
$$;

create or replace function public.gift_status() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  me devices;
begin
  if auth.uid() is null then raise exception 'no_session'; end if;
  select * into me from devices where user_id = auth.uid() and couple_id is not null limit 1;
  if me.id is null then return json_build_object('best', 0); end if;
  return json_build_object('best', public.couple_best_streak(me.couple_id));
end $$;

drop function if exists public.send_gift(text, text);

create or replace function public.send_gift(p_sticker text, p_note text default null, p_lat double precision default null, p_lng double precision default null, p_place text default null) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  me devices;
  partner uuid;
  g uuid;
begin
  if uid is null then raise exception 'no_session'; end if;
  select * into me from devices where user_id = uid and couple_id is not null limit 1;
  if me.id is null then return json_build_object('error', 'no_couple'); end if;
  if not exists (select 1 from public.gift_catalog() c where c.key = p_sticker) then
    return json_build_object('error', 'bad_gift');
  end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    return json_build_object('error', 'bad_place');
  end if;
  perform pg_advisory_xact_lock(hashtext('gift:' || uid::text));
  select id into partner from devices
  where couple_id = me.couple_id and user_id is distinct from uid
  order by created_at limit 1;
  if partner is null then return json_build_object('error', 'no_partner'); end if;
  if not public.gift_owned(me.couple_id, p_sticker) then
    return json_build_object('error', 'locked');
  end if;
  if (select count(*) from gifts where from_device = me.id and source = 'send' and created_at > now() - interval '1 day') >= 20 then
    return json_build_object('error', 'too_many');
  end if;
  insert into gifts (couple_id, from_device, to_device, source, sticker, note, lat, lng, place_name)
  values (me.couple_id, me.id, partner, 'send', p_sticker, nullif(left(trim(coalesce(p_note, '')), 80), ''),
    p_lat, p_lng, case when p_lat is null then null else nullif(left(trim(coalesce(p_place, '')), 120), '') end)
  returning id into g;
  return json_build_object('gift', g);
end $$;

create or replace function public.check_pin_gift() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.gift is not null and (tg_op = 'INSERT' or new.gift is distinct from old.gift)
     and not public.gift_owned(new.couple_id, new.gift) then
    raise exception 'gift_locked';
  end if;
  return new;
end $$;

drop trigger if exists memories_gift_owned on memories;
create trigger memories_gift_owned before insert or update of gift on memories
  for each row when (new.gift is not null) execute function public.check_pin_gift();
drop trigger if exists wishes_gift_owned on wishes;
create trigger wishes_gift_owned before insert or update of gift on wishes
  for each row when (new.gift is not null) execute function public.check_pin_gift();
drop trigger if exists dates_gift_owned on dates;
create trigger dates_gift_owned before insert or update of gift on dates
  for each row when (new.gift is not null) execute function public.check_pin_gift();

create or replace function public.check_sticker_snap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'sticker' and not public.gift_owned(new.couple_id, new.body) then
    raise exception 'sticker_locked';
  end if;
  return new;
end $$;

drop trigger if exists snaps_sticker_owned on snaps;
create trigger snaps_sticker_owned before insert on snaps
  for each row when (new.kind = 'sticker') execute function public.check_sticker_snap();

create or replace function public.open_gift(p_gift uuid) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  g gifts;
  was boolean;
begin
  if auth.uid() is null then raise exception 'no_session'; end if;
  select * into g from gifts
  where id = p_gift and to_device in (select public.my_device_ids())
  for update;
  if g.id is null then return json_build_object('error', 'not_found'); end if;
  was := g.opened_at is not null;
  if not was then
    update gifts set sticker = coalesce(sticker, public.random_sticker()), opened_at = now()
    where id = g.id returning * into g;
  end if;
  return json_build_object('gift', g.id, 'sticker', g.sticker, 'holo', g.holo, 'source', g.source,
    'note', g.note, 'from_device', g.from_device, 'opened_at', g.opened_at, 'already', was);
end $$;

create or replace function public.redeem_code(p_code text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  me devices;
  c gift_codes;
  norm text := regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
  g uuid;
  picked text;
begin
  if uid is null then raise exception 'no_session'; end if;
  select * into me from devices where user_id = uid and couple_id is not null limit 1;
  if me.id is null then return json_build_object('error', 'no_couple'); end if;
  if (select count(*) from gift_attempts where user_id = uid and at > now() - interval '1 hour') >= 15 then
    return json_build_object('error', 'too_many');
  end if;
  select * into c from gift_codes where code = norm for update;
  if c.code is null then
    insert into gift_attempts (user_id) values (uid);
    delete from gift_attempts where at < now() - interval '1 day';
    return json_build_object('error', 'not_found');
  end if;
  if c.redeemed_at is not null then
    if c.redeemed_couple = me.couple_id then
      return json_build_object('error', 'yours', 'gift', c.gift_id);
    end if;
    return json_build_object('error', 'used');
  end if;
  insert into gifts (couple_id, to_device, source, sticker, holo)
  values (me.couple_id, me.id, 'nfc', coalesce(c.sticker, public.random_sticker()), true)
  returning id, sticker into g, picked;
  update gift_codes set redeemed_at = now(), redeemed_couple = me.couple_id, gift_id = g where code = c.code;
  return json_build_object('gift', g, 'sticker', picked);
end $$;

revoke all on function public.gift_catalog() from public, anon, authenticated;
revoke all on function public.random_sticker() from public, anon, authenticated;
revoke all on function public.couple_best_streak(uuid) from public, anon, authenticated;
revoke all on function public.gift_owned(uuid, text) from public, anon, authenticated;
revoke all on function public.check_sticker_snap() from public, anon, authenticated;
revoke all on function public.check_pin_gift() from public, anon, authenticated;
revoke all on function public.gift_status() from public, anon;
revoke all on function public.send_gift(text, text, double precision, double precision, text) from public, anon;
revoke all on function public.open_gift(uuid) from public, anon;
revoke all on function public.redeem_code(text) from public, anon;
grant execute on function public.gift_status() to authenticated;
grant execute on function public.send_gift(text, text, double precision, double precision, text) to authenticated;
grant execute on function public.open_gift(uuid) to authenticated;
grant execute on function public.redeem_code(text) to authenticated;

revoke update on couples from anon, authenticated;
grant update (explore_mode) on couples to authenticated;
revoke update on devices from anon, authenticated;
grant update (name, tz, morning_at, night_at, push_subscription) on devices to authenticated;
revoke update on capsules from anon, authenticated;
grant update (opened_at) on capsules to authenticated;
revoke update, delete on capsule_contents from anon, authenticated;
revoke update on special_days from anon, authenticated;
grant update (kind, title, person, day) on special_days to authenticated;
revoke update, delete on pets from anon, authenticated;
grant update (name, color, accessory) on pets to authenticated;
revoke update, delete on pet_care from anon, authenticated;
revoke update on pet_items from anon, authenticated;
revoke insert, update, delete on gifts from anon, authenticated;
revoke all on gift_codes from anon, authenticated;
revoke all on gift_attempts from anon, authenticated;

do $$
declare pol record;
begin
  for pol in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('couples','devices','memories','missions','dates','snaps','streak_days','wishes','locations','presence','pair_attempts','special_days','capsules','capsule_contents','pets','pet_care','pet_items','gifts','gift_codes','gift_attempts')
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

create policy "couple read" on couples for select to authenticated
  using (id in (select public.my_couple_ids()));
create policy "couple update" on couples for update to authenticated
  using (id in (select public.my_couple_ids())) with check (id in (select public.my_couple_ids()));

create policy "devices read" on devices for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "devices update own" on devices for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "memories read" on memories for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "memories insert" on memories for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and author_device in (select public.my_device_ids()));
create policy "memories update" on memories for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "memories delete" on memories for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "missions read" on missions for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "missions insert" on missions for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and requested_by in (select public.my_device_ids()));
create policy "missions update" on missions for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "missions delete" on missions for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "dates read" on dates for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "dates insert" on dates for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()));
create policy "dates update" on dates for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "dates delete" on dates for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "snaps read" on snaps for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "snaps insert" on snaps for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and sender in (select public.my_device_ids()));
create policy "snaps update" on snaps for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "snaps delete" on snaps for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "wishes read" on wishes for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "wishes insert" on wishes for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()));
create policy "wishes update" on wishes for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "wishes delete" on wishes for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "special days read" on special_days for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "special days insert" on special_days for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()));
create policy "special days update" on special_days for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "special days delete" on special_days for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "capsules read" on capsules for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "capsules insert" on capsules for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()) and open_at > now() and opened_at is null and announced = false and notified = false);
create policy "capsules update" on capsules for update to authenticated
  using (couple_id in (select public.my_couple_ids()) and open_at <= now()) with check (couple_id in (select public.my_couple_ids()));
create policy "capsules delete" on capsules for delete to authenticated
  using (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()));

create policy "capsule contents read" on capsule_contents for select to authenticated
  using (exists (select 1 from capsules c where c.id = capsule_id and c.couple_id in (select public.my_couple_ids()) and c.open_at <= now()));
create policy "capsule contents insert" on capsule_contents for insert to authenticated
  with check (exists (select 1 from capsules c where c.id = capsule_id and c.couple_id in (select public.my_couple_ids()) and c.created_by in (select public.my_device_ids()) and c.open_at > now()));

create policy "streak read" on streak_days for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "streak insert" on streak_days for insert to authenticated
  with check (
    couple_id in (select public.my_couple_ids())
    and device_id in (select public.my_device_ids())
    and day ~ '^\d{4}-\d{2}-\d{2}$'
    and to_char(day::date, 'YYYY-MM-DD') = day
    and day between to_char((now() at time zone 'utc') - interval '2 day', 'YYYY-MM-DD')
                and to_char((now() at time zone 'utc') + interval '1 day', 'YYYY-MM-DD')
  );
create policy "streak delete" on streak_days for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "locations read" on locations for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "locations insert" on locations for insert to authenticated
  with check (device_id in (select public.my_device_ids()) and couple_id in (select public.my_couple_ids()));
create policy "locations update" on locations for update to authenticated
  using (device_id in (select public.my_device_ids())) with check (device_id in (select public.my_device_ids()) and couple_id in (select public.my_couple_ids()));
create policy "locations delete" on locations for delete to authenticated
  using (device_id in (select public.my_device_ids()));

create policy "pets read" on pets for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "pets insert" on pets for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()));
create policy "pets update" on pets for update to authenticated
  using (couple_id in (select public.my_couple_ids())) with check (couple_id in (select public.my_couple_ids()));
create policy "pet items read" on pet_items for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "pet items insert" on pet_items for insert to authenticated
  with check (couple_id in (select public.my_couple_ids()) and created_by in (select public.my_device_ids()));
create policy "pet items delete" on pet_items for delete to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "pet care read" on pet_care for select to authenticated
  using (couple_id in (select public.my_couple_ids()));
create policy "pet care insert" on pet_care for insert to authenticated
  with check (
    couple_id in (select public.my_couple_ids())
    and device_id in (select public.my_device_ids())
    and pushed_at is null
    and day between to_char((now() at time zone 'utc') - interval '1 day', 'YYYY-MM-DD')
                and to_char((now() at time zone 'utc') + interval '1 day', 'YYYY-MM-DD')
  );
create policy "gifts read" on gifts for select to authenticated
  using (couple_id in (select public.my_couple_ids()));

create policy "presence own" on presence for all to authenticated
  using (device_id in (select public.my_device_ids())) with check (device_id in (select public.my_device_ids()));

do $$
declare t text;
begin
  foreach t in array array['memories','missions','devices','dates','snaps','streak_days','wishes','couples','locations','special_days','capsules','pets','pet_care','pet_items','gifts'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

drop policy if exists "public read memories bucket" on storage.objects;
drop policy if exists "public upload memories bucket" on storage.objects;
drop policy if exists "public delete memories bucket" on storage.objects;
drop policy if exists "couple read memories bucket" on storage.objects;
drop policy if exists "couple upload memories bucket" on storage.objects;
drop policy if exists "couple delete memories bucket" on storage.objects;

create policy "couple read memories bucket" on storage.objects for select to authenticated
  using (bucket_id = 'memories' and (storage.foldername(name))[1] in (select c::text from public.my_couple_ids() as c)
    and (regexp_replace(name, '^.*/', '') not like 'cap-%' or public.capsule_file_open(name)));
create policy "couple upload memories bucket" on storage.objects for insert to authenticated
  with check (bucket_id = 'memories' and (storage.foldername(name))[1] in (select c::text from public.my_couple_ids() as c)
    and public.couple_storage_ok(name));
create policy "couple delete memories bucket" on storage.objects for delete to authenticated
  using (bucket_id = 'memories' and (storage.foldername(name))[1] in (select c::text from public.my_couple_ids() as c));

do $$
begin
  update storage.buckets
  set allowed_mime_types = array(
    select distinct t from unnest(allowed_mime_types || array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime','audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/aac']) as t
  )
  where id = 'memories' and allowed_mime_types is not null and cardinality(allowed_mime_types) > 0;
  update storage.buckets
  set file_size_limit = 52428800
  where id = 'memories' and file_size_limit is not null and file_size_limit < 52428800;
exception when others then
  null;
end $$;
