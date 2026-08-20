-- Supabase schema for Du an 12 (Vercel + Postgres)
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
  created_by text,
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
  id bigint generated always as identity primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  event_code text not null,
  event_name text not null,
  event_date date not null,
  student_id text not null,
  token_id text not null,
  checked_in_by text not null,
  checked_in_at timestamptz not null,
  unique(event_id, student_id)
);

create index if not exists idx_users_role on public.users(role);
create index if not exists idx_events_created_at on public.events(created_at desc);
create index if not exists idx_events_code on public.events(code);
create index if not exists idx_event_organizers_organizer on public.event_organizers(organizer_id);
create index if not exists idx_student_tokens_event on public.student_tokens(event_id);
create index if not exists idx_attendance_event on public.attendance_records(event_id);

create or replace function public.increment_event_attendance(event_uuid uuid)
returns void
language sql
security definer
as $$
  update public.events
  set attendance_count = attendance_count + 1,
      updated_at = now()
  where id = event_uuid;
$$;

create or replace function public.check_in_student(
  p_event_id uuid,
  p_token_hash text,
  p_checked_in_by text,
  p_now timestamptz
)
returns table(
  ok boolean,
  message text,
  student_id text,
  already_checked_in boolean
)
language plpgsql
security definer
as $$
declare
  v_token public.student_tokens%rowtype;
  v_event public.events%rowtype;
  v_inserted integer;
begin
  select * into v_token
  from public.student_tokens
  where public.student_tokens.token_hash = p_token_hash
  for update;

  if not found then
    return query select false, 'Khong tim thay QR sinh vien.', null::text, false;
    return;
  end if;

  if v_token.event_id <> p_event_id then
    return query select false, 'QR khong khop voi su kien dang chon.', null::text, false;
    return;
  end if;

  if v_token.used_at is not null then
    return query select false, 'QR da duoc su dung.', v_token.student_id, false;
    return;
  end if;

  if v_token.expires_at < p_now then
    return query select false, 'QR da het han.', v_token.student_id, false;
    return;
  end if;

  select * into v_event
  from public.events
  where public.events.id = p_event_id;

  if not found then
    return query select false, 'Khong tim thay su kien.', null::text, false;
    return;
  end if;

  insert into public.attendance_records(
    event_id,
    event_code,
    event_name,
    event_date,
    student_id,
    token_id,
    checked_in_by,
    checked_in_at
  ) values (
    p_event_id,
    v_event.code,
    v_event.name,
    v_event.event_date,
    v_token.student_id,
    p_token_hash,
    p_checked_in_by,
    p_now
  )
  on conflict on constraint attendance_records_event_id_student_id_key do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted > 0 then
    update public.student_tokens
    set used_at = p_now
    where public.student_tokens.token_hash = p_token_hash;

    update public.events
    set attendance_count = attendance_count + 1,
        updated_at = p_now
    where public.events.id = p_event_id;

    return query select true, null::text, v_token.student_id, false;
    return;
  end if;

  update public.student_tokens
  set used_at = coalesce(used_at, p_now)
  where public.student_tokens.token_hash = p_token_hash;

  return query select true, null::text, v_token.student_id, true;
end;
$$;

-- For server-side API (service role), RLS is optional.
-- If you enable RLS, add service-role policies or use rpc wrappers.
