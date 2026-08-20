-- Enable UUID generation helpers.
create extension if not exists pgcrypto;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  role text not null check (role in ('ADMIN', 'ORGANIZER')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  event_date date not null,
  description text not null default '',
  is_active boolean not null default false,
  attendance_count integer not null default 0,
  location_latitude double precision,
  location_longitude double precision,
  location_radius_meters double precision,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_organizers (
  event_id uuid not null references public.events(id) on delete cascade,
  organizer_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, organizer_id)
);

create table if not exists public.student_tokens (
  token_hash text primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  event_code text not null,
  student_id text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists public.attendance_records (
  id bigserial primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  event_code text not null,
  event_name text not null,
  event_date date not null,
  student_id text not null,
  token_hash text not null,
  checked_in_by uuid references public.users(id) on delete set null,
  checked_in_at timestamptz not null default now(),
  unique (event_id, student_id)
);

create index if not exists idx_event_organizers_organizer on public.event_organizers(organizer_id);
create index if not exists idx_attendance_event_checked on public.attendance_records(event_id, checked_in_at desc);
create index if not exists idx_student_tokens_event on public.student_tokens(event_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_users_set_updated_at on public.users;
create trigger trg_users_set_updated_at
before update on public.users
for each row
execute function public.set_updated_at();

drop trigger if exists trg_events_set_updated_at on public.events;
create trigger trg_events_set_updated_at
before update on public.events
for each row
execute function public.set_updated_at();

create or replace function public.check_in_student(
  p_event_id uuid,
  p_token_hash text,
  p_checked_in_by uuid,
  p_now timestamptz default now()
)
returns table (
  ok boolean,
  already_checked_in boolean,
  student_id text,
  message text
)
language plpgsql
as $$
declare
  v_token public.student_tokens%rowtype;
  v_attendance public.attendance_records%rowtype;
  v_event public.events%rowtype;
begin
  select *
    into v_token
    from public.student_tokens
   where token_hash = p_token_hash
   for update;

  if not found then
    return query select false, false, null::text, 'Khong tim thay QR sinh vien.';
    return;
  end if;

  if v_token.event_id <> p_event_id then
    return query select false, false, v_token.student_id, 'QR khong khop voi su kien dang chon.';
    return;
  end if;

  if v_token.used_at is not null then
    return query select false, false, v_token.student_id, 'QR da duoc su dung.';
    return;
  end if;

  if v_token.expires_at < p_now then
    return query select false, false, v_token.student_id, 'QR da het han.';
    return;
  end if;

  select *
    into v_event
    from public.events
   where id = p_event_id
   for update;

  if not found then
    return query select false, false, v_token.student_id, 'Khong tim thay su kien.';
    return;
  end if;

  select *
    into v_attendance
    from public.attendance_records
   where event_id = p_event_id and student_id = v_token.student_id
   for update;

  if found then
    update public.student_tokens
       set used_at = p_now
     where token_hash = p_token_hash;

    return query select true, true, v_token.student_id, 'OK';
    return;
  end if;

  insert into public.attendance_records (
    event_id,
    event_code,
    event_name,
    event_date,
    student_id,
    token_hash,
    checked_in_by,
    checked_in_at
  ) values (
    v_event.id,
    v_event.code,
    v_event.name,
    v_event.event_date,
    v_token.student_id,
    p_token_hash,
    p_checked_in_by,
    p_now
  );

  update public.student_tokens
     set used_at = p_now
   where token_hash = p_token_hash;

  update public.events
     set attendance_count = attendance_count + 1,
         updated_at = p_now
   where id = p_event_id;

  return query select true, false, v_token.student_id, 'OK';
end;
$$;

-- Optional safety when exposing this database beyond service-role access.
alter table public.users enable row level security;
alter table public.events enable row level security;
alter table public.event_organizers enable row level security;
alter table public.student_tokens enable row level security;
alter table public.attendance_records enable row level security;

-- Keep default policies locked down; service role bypasses RLS.
drop policy if exists deny_all_users on public.users;
create policy deny_all_users on public.users for all to public using (false) with check (false);

drop policy if exists deny_all_events on public.events;
create policy deny_all_events on public.events for all to public using (false) with check (false);

drop policy if exists deny_all_event_organizers on public.event_organizers;
create policy deny_all_event_organizers on public.event_organizers for all to public using (false) with check (false);

drop policy if exists deny_all_student_tokens on public.student_tokens;
create policy deny_all_student_tokens on public.student_tokens for all to public using (false) with check (false);

drop policy if exists deny_all_attendance on public.attendance_records;
create policy deny_all_attendance on public.attendance_records for all to public using (false) with check (false);