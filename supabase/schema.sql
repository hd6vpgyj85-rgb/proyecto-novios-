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
alter table couples add column if not exists last_onthisday text;
alter table devices add column if not exists tz text;
alter table devices add column if not exists morning_at text;
alter table devices add column if not exists night_at text;
alter table devices add column if not exists last_morning text;
alter table devices add column if not exists last_night text;
alter table memories add column if not exists cat text;
alter table memories add column if not exists voice_url text;
alter table dates add column if not exists cat text;
alter table snaps add column if not exists voice_url text;
alter table snaps add column if not exists reaction text;
alter table missions drop constraint if exists missions_status_check;
alter table missions add constraint missions_status_check check (status in ('pending','review','completed'));
alter table snaps add column if not exists reply_to uuid;
alter table snaps drop constraint if exists snaps_kind_check;
alter table snaps add constraint snaps_kind_check check (kind in ('photo','text','voice'));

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

drop policy if exists "public read couples" on couples;
drop policy if exists "public insert couples" on couples;
drop policy if exists "public delete couples" on couples;
drop policy if exists "public update couples" on couples;
drop policy if exists "public all devices" on devices;
drop policy if exists "public all memories" on memories;
drop policy if exists "public all missions" on missions;
drop policy if exists "public all dates" on dates;
drop policy if exists "public all snaps" on snaps;
drop policy if exists "public all streak_days" on streak_days;
drop policy if exists "public all wishes" on wishes;
drop policy if exists "public all locations" on locations;
drop policy if exists "public all presence" on presence;

create policy "public read couples" on couples for select using (true);
create policy "public insert couples" on couples for insert with check (true);
create policy "public delete couples" on couples for delete using (true);
create policy "public update couples" on couples for update using (true) with check (true);
create policy "public all devices" on devices for all using (true) with check (true);
create policy "public all memories" on memories for all using (true) with check (true);
create policy "public all missions" on missions for all using (true) with check (true);
create policy "public all dates" on dates for all using (true) with check (true);
create policy "public all snaps" on snaps for all using (true) with check (true);
create policy "public all streak_days" on streak_days for all using (true) with check (true);
create policy "public all wishes" on wishes for all using (true) with check (true);
create policy "public all locations" on locations for all using (true) with check (true);
create policy "public all presence" on presence for all using (true) with check (true);

do $$
declare t text;
begin
  foreach t in array array['memories','missions','devices','dates','snaps','streak_days','wishes','couples','locations'] loop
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

create policy "public read memories bucket" on storage.objects for select using (bucket_id = 'memories');
create policy "public upload memories bucket" on storage.objects for insert with check (bucket_id = 'memories');
create policy "public delete memories bucket" on storage.objects for delete using (bucket_id = 'memories');
