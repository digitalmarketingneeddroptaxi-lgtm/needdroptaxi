-- Need Drop Taxi - Supabase PostgreSQL Schema (Profiles + Bookings)
-- Run in Supabase Dashboard -> SQL Editor

create extension if not exists pgcrypto;

-- 1. User Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  mobile text default '',
  address text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select using (auth.uid() = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update using (auth.uid() = id);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles for insert with check (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email, mobile)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''), coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'mobile', ''))
  on conflict (id) do update set
    full_name = excluded.full_name,
    email = excluded.email,
    mobile = coalesce(nullif(excluded.mobile, ''), public.profiles.mobile);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

-- 2. Bookings Table
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  booking_ref text unique not null,
  user_id uuid references auth.users(id) on delete set null,
  customer_name text not null,
  customer_email text not null,
  customer_mobile text not null,
  pickup_address text not null,
  trip_type text not null default 'one-way',
  pickup_location text not null,
  drop_location text default '',
  stops jsonb not null default '[]'::jsonb,
  departure_date text not null,
  return_date text default '',
  pickup_time text not null,
  package_details text default '',
  distance_km numeric default 0,
  vehicle_type text not null,
  vehicle_model text not null,
  seats text not null,
  fuel_type text default '',
  add_ons jsonb not null default '{}'::jsonb,
  base_fare numeric not null default 0,
  driver_charges numeric not null default 0,
  late_night_charge numeric not null default 0,
  interstate_permit_charge numeric not null default 0,
  addons_charge numeric not null default 0,
  total_fare numeric not null,
  payment_type text not null default 'ADVANCE',
  paid_amount numeric not null,
  balance_amount numeric not null default 0,
  razorpay_payment_id text not null,
  payment_status text not null default 'PAID',
  booking_status text not null default 'CONFIRMED',
  notification_status jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_bookings_user_id on public.bookings(user_id);
create index if not exists idx_bookings_created_at on public.bookings(created_at desc);
create index if not exists idx_bookings_razorpay_id on public.bookings(razorpay_payment_id);

alter table public.bookings enable row level security;

drop policy if exists bookings_insert_public on public.bookings;
create policy bookings_insert_public on public.bookings for insert to anon, authenticated with check (true);

drop policy if exists bookings_select_own on public.bookings;
create policy bookings_select_own on public.bookings for select to authenticated using (auth.uid() = user_id);

-- Table-level grants required for REST API access with publishable/anon & authenticated roles
grant usage on schema public to anon, authenticated;
grant insert on public.bookings to anon, authenticated;
grant select on public.bookings to authenticated;
grant select, insert, update on public.profiles to authenticated;


-- ==========================================
-- SUPER ADMIN ACCESS & RLS POLICIES
-- ==========================================
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'SUPER_ADMIN',
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

drop policy if exists admin_users_select_self on public.admin_users;
create policy admin_users_select_self
  on public.admin_users for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists bookings_admin_all on public.bookings;
create policy bookings_admin_all
  on public.bookings for all to authenticated
  using (exists (select 1 from public.admin_users a where a.user_id = auth.uid()))
  with check (exists (select 1 from public.admin_users a where a.user_id = auth.uid()));

drop policy if exists profiles_admin_select on public.profiles;
create policy profiles_admin_select
  on public.profiles for select to authenticated
  using (exists (select 1 from public.admin_users a where a.user_id = auth.uid()));

grant select on public.admin_users to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;

-- ==========================================
-- PHASE 1: DRIVERS & TRIP ASSIGNMENT
-- ==========================================
create table if not exists public.drivers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null,
  email text,
  mobile text not null,
  vehicle_model text not null default 'Maruti Dzire',
  vehicle_number text not null default '',
  status text not null default 'AVAILABLE', -- AVAILABLE | ASSIGNED | INACTIVE
  created_at timestamptz not null default now()
);

alter table public.drivers enable row level security;

drop policy if exists drivers_admin_all on public.drivers;
create policy drivers_admin_all
  on public.drivers for all to authenticated
  using (exists (select 1 from public.admin_users a where a.user_id = auth.uid()))
  with check (exists (select 1 from public.admin_users a where a.user_id = auth.uid()));

drop policy if exists drivers_select_self on public.drivers;
create policy drivers_select_self
  on public.drivers for select to authenticated
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.drivers to authenticated;

-- Add driver assignment & trip progress columns to public.bookings
alter table public.bookings
  add column if not exists driver_id uuid references public.drivers(id) on delete set null,
  add column if not exists driver_name text,
  add column if not exists driver_mobile text,
  add column if not exists vehicle_number text,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;

drop policy if exists bookings_driver_select on public.bookings;
create policy bookings_driver_select
  on public.bookings for select to authenticated
  using (exists (select 1 from public.drivers d where d.id = bookings.driver_id and d.user_id = auth.uid()));

drop policy if exists bookings_driver_update on public.bookings;
create policy bookings_driver_update
  on public.bookings for update to authenticated
  using (exists (select 1 from public.drivers d where d.id = bookings.driver_id and d.user_id = auth.uid()))
  with check (exists (select 1 from public.drivers d where d.id = bookings.driver_id and d.user_id = auth.uid()));

-- Allow authenticated customers to submit reschedule / cancellation requests on their own bookings
drop policy if exists bookings_customer_request_update on public.bookings;
create policy bookings_customer_request_update
  on public.bookings for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and booking_status in ('CANCEL_REQUESTED', 'RESCHEDULE_REQUESTED'));
