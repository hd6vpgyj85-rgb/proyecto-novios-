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

create table if not exists streak_days (
  couple_id uuid references couples(id) on delete cascade,
  day text not null,
  device_id uuid not null,
  created_at timestamptz default now(),
  primary key (couple_id, day, device_id)
);

alter table couples enable row level security;
alter table devices enable row level security;
alter table memories enable row level security;
alter table missions enable row level security;
alter table dates enable row level security;
alter table snaps enable row level security;
alter table streak_days enable row level security;

drop policy if exists "public read couples" on couples;
drop policy if exists "public insert couples" on couples;
drop policy if exists "public delete couples" on couples;
drop policy if exists "public all devices" on devices;
drop policy if exists "public all memories" on memories;
drop policy if exists "public all missions" on missions;
drop policy if exists "public all dates" on dates;
drop policy if exists "public all snaps" on snaps;
drop policy if exists "public all streak_days" on streak_days;

create policy "public read couples" on couples for select using (true);
create policy "public insert couples" on couples for insert with check (true);
create policy "public delete couples" on couples for delete using (true);
create policy "public all devices" on devices for all using (true) with check (true);
create policy "public all memories" on memories for all using (true) with check (true);
create policy "public all missions" on missions for all using (true) with check (true);
create policy "public all dates" on dates for all using (true) with check (true);
create policy "public all snaps" on snaps for all using (true) with check (true);
create policy "public all streak_days" on streak_days for all using (true) with check (true);

do $$
declare t text;
begin
  foreach t in array array['memories','missions','devices','dates','snaps','streak_days'] loop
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
