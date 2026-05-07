create table if not exists public.circuits (
  relay_index integer primary key check (relay_index between 1 and 32),
  name text not null,
  relay_on boolean not null default false,
  tariff_idr_per_kwh numeric(12, 2) not null default 1444.70,
  command_nonce bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.power_readings (
  id bigserial primary key,
  relay_index integer not null references public.circuits(relay_index) on delete cascade,
  voltage_rms numeric(10, 2) not null default 0,
  current_rms numeric(10, 4) not null default 0,
  power_watts numeric(12, 3) not null default 0,
  apparent_va numeric(12, 3) not null default 0,
  power_factor numeric(6, 4) not null default 0,
  energy_wh numeric(14, 6) not null default 0,
  relay_on boolean not null default false,
  estimated_cost_idr_per_hour numeric(12, 2),
  measured_at timestamptz not null default now()
);

create index if not exists power_readings_latest_idx
  on public.power_readings (relay_index, measured_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_circuits_updated_at on public.circuits;
create trigger set_circuits_updated_at
before update on public.circuits
for each row
execute function public.set_updated_at();

alter table public.circuits enable row level security;
alter table public.power_readings enable row level security;

drop policy if exists "anon can read circuits" on public.circuits;
create policy "anon can read circuits"
on public.circuits
for select
to anon
using (true);

drop policy if exists "anon can insert circuits" on public.circuits;
create policy "anon can insert circuits"
on public.circuits
for insert
to anon
with check (true);

drop policy if exists "anon can update circuits" on public.circuits;
create policy "anon can update circuits"
on public.circuits
for update
to anon
using (true)
with check (true);

drop policy if exists "anon can read power readings" on public.power_readings;
create policy "anon can read power readings"
on public.power_readings
for select
to anon
using (true);

drop policy if exists "anon can insert power readings" on public.power_readings;
create policy "anon can insert power readings"
on public.power_readings
for insert
to anon
with check (true);

alter table public.circuits
  add column if not exists mode text not null default 'manual';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'circuits_mode_check'
  ) then
    alter table public.circuits
      add constraint circuits_mode_check check (mode in ('manual','schedule','auto'));
  end if;
end$$;

alter table public.circuits
  add column if not exists standby_threshold_w numeric(10, 2) not null default 5.00;

alter table public.power_readings
  add column if not exists temperature_c numeric(6, 2);

alter table public.circuits
  add column if not exists circuit_type text not null default 'lainnya';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'circuits_circuit_type_check'
  ) then
    alter table public.circuits
      add constraint circuits_circuit_type_check check (circuit_type in ('kipas','kulkas','lampu','lainnya'));
  end if;
end$$;

alter table public.circuits
  add column if not exists temp_threshold_c numeric(5, 2) not null default 33.00;

create table if not exists public.occupancy (
  id bigserial primary key,
  event_type text not null check (event_type in ('enter','exit','present')),
  occupant_count integer not null default 0,
  distance_a_cm numeric(8, 2),
  distance_b_cm numeric(8, 2),
  measured_at timestamptz not null default now()
);

create index if not exists occupancy_measured_at_idx
  on public.occupancy (measured_at desc);

create table if not exists public.schedules (
  relay_index integer primary key references public.circuits(relay_index) on delete cascade,
  enabled boolean not null default false,
  on_time time,
  off_time time,
  days_mask smallint not null default 127,
  updated_at timestamptz not null default now()
);

drop trigger if exists set_schedules_updated_at on public.schedules;
create trigger set_schedules_updated_at
before update on public.schedules
for each row
execute function public.set_updated_at();

create table if not exists public.recommendations (
  id bigserial primary key,
  relay_index integer references public.circuits(relay_index) on delete cascade,
  kind text not null check (kind in ('schedule_suggestion','standby_waste','empty_house_active')),
  title text not null,
  message text not null,
  savings_idr_per_month numeric(12, 2),
  payload jsonb,
  created_at timestamptz not null default now(),
  dismissed_at timestamptz
);

create index if not exists recommendations_active_idx
  on public.recommendations (dismissed_at, created_at desc);

alter table public.occupancy enable row level security;
alter table public.schedules enable row level security;
alter table public.recommendations enable row level security;

drop policy if exists "anon can read occupancy" on public.occupancy;
create policy "anon can read occupancy"
on public.occupancy
for select
to anon
using (true);

drop policy if exists "anon can insert occupancy" on public.occupancy;
create policy "anon can insert occupancy"
on public.occupancy
for insert
to anon
with check (true);

drop policy if exists "anon can update occupancy" on public.occupancy;
create policy "anon can update occupancy"
on public.occupancy
for update
to anon
using (true)
with check (true);

drop policy if exists "anon can read schedules" on public.schedules;
create policy "anon can read schedules"
on public.schedules
for select
to anon
using (true);

drop policy if exists "anon can insert schedules" on public.schedules;
create policy "anon can insert schedules"
on public.schedules
for insert
to anon
with check (true);

drop policy if exists "anon can update schedules" on public.schedules;
create policy "anon can update schedules"
on public.schedules
for update
to anon
using (true)
with check (true);

drop policy if exists "anon can read recommendations" on public.recommendations;
create policy "anon can read recommendations"
on public.recommendations
for select
to anon
using (true);

drop policy if exists "anon can insert recommendations" on public.recommendations;
create policy "anon can insert recommendations"
on public.recommendations
for insert
to anon
with check (true);

drop policy if exists "anon can update recommendations" on public.recommendations;
create policy "anon can update recommendations"
on public.recommendations
for update
to anon
using (true)
with check (true);

insert into public.circuits (relay_index, name, relay_on, tariff_idr_per_kwh, command_nonce, mode, standby_threshold_w, circuit_type, temp_threshold_c)
values
  (1, 'Kipas', true, 1444.70, 0, 'manual', 5.00, 'kipas', 33.00),
  (2, 'Kulkas', true, 1444.70, 0, 'manual', 5.00, 'kulkas', 33.00)
on conflict (relay_index) do nothing;

insert into public.schedules (relay_index, enabled, on_time, off_time)
values
  (1, false, null, null),
  (2, false, null, null)
on conflict (relay_index) do nothing;
