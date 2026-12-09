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

alter table couples enable row level security;
alter table devices enable row level security;
alter table memories enable row level security;
alter table missions enable row level security;

create policy "public read couples" on couples for select using (true);
create policy "public insert couples" on couples for insert with check (true);

create policy "public all devices" on devices for all using (true) with check (true);
create policy "public all memories" on memories for all using (true) with check (true);
create policy "public all missions" on missions for all using (true) with check (true);

alter publication supabase_realtime add table memories, missions, devices;

create policy "public read memories bucket" on storage.objects for select using (bucket_id = 'memories');
create policy "public upload memories bucket" on storage.objects for insert with check (bucket_id = 'memories');
