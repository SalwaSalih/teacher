-- =====================================================================
-- Aktivitetsplan: databaseoppsett for Supabase
-- Lim inn ALT i Supabase → SQL Editor → New query, og trykk "Run".
-- Trygt å kjøre på nytt: eksisterende data blir ikke slettet.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. GODKJENTE E-POSTER
--    Bare e-poster i denne tabellen kan registrere seg og bruke siden.
--    Legg til lærere i Supabase → Table Editor → approved_emails → Insert row.
-- ---------------------------------------------------------------------
create table if not exists public.approved_emails (
  email      text primary key,
  note       text,                      -- valgfritt, f.eks. navnet til læreren
  created_at timestamptz not null default now()
);
-- Administratorer kan legge til og fjerne lærere på admin-siden (admin.html).
alter table public.approved_emails add column if not exists is_admin boolean not null default false;
alter table public.approved_emails enable row level security;

-- Lagre e-poster med små bokstaver, så «Navn@Gmail.com» og «navn@gmail.com» blir det samme.
create or replace function public.lowercase_approved_email()
returns trigger language plpgsql as $$
begin
  new.email := lower(trim(new.email));
  return new;
end $$;

drop trigger if exists approved_emails_lowercase on public.approved_emails;
create trigger approved_emails_lowercase
  before insert or update on public.approved_emails
  for each row execute function public.lowercase_approved_email();

-- Er den innloggede brukeren godkjent?
create or replace function public.is_approved()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.approved_emails a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
grant execute on function public.is_approved() to anon, authenticated;

-- Er den innloggede brukeren administrator?
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.approved_emails a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', '')) and a.is_admin
  );
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- BARE administratorer kan se og endre listen. Ingen andre, verken lærere eller besøkende.
-- En administrator kan ikke fjerne seg selv eller ta bort sin egen admin-rolle,
-- så det finnes alltid minst én administrator.
drop policy if exists "Admin kan se listen" on public.approved_emails;
create policy "Admin kan se listen"
  on public.approved_emails for select to authenticated
  using (public.is_admin());

drop policy if exists "Admin kan legge til" on public.approved_emails;
create policy "Admin kan legge til"
  on public.approved_emails for insert to authenticated
  with check (public.is_admin());

drop policy if exists "Admin kan endre andre" on public.approved_emails;
create policy "Admin kan endre andre"
  on public.approved_emails for update to authenticated
  using (public.is_admin() and email <> lower(coalesce(auth.jwt() ->> 'email', '')))
  with check (public.is_admin());

drop policy if exists "Admin kan fjerne andre" on public.approved_emails;
create policy "Admin kan fjerne andre"
  on public.approved_emails for delete to authenticated
  using (public.is_admin() and email <> lower(coalesce(auth.jwt() ->> 'email', '')));

-- Liste til admin-siden: godkjente e-poster + om læreren har registrert seg.
create or replace function public.admin_teachers()
returns table (email text, note text, is_admin boolean, created_at timestamptz, registered boolean, full_name text, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN';
  end if;
  return query
    select a.email, a.note, a.is_admin, a.created_at, (u.id is not null), p.full_name, u.last_sign_in_at
    from public.approved_emails a
    left join auth.users u on lower(u.email) = a.email
    left join public.profiles p on p.id = u.id
    order by a.is_admin desc, a.created_at;
end $$;
revoke execute on function public.admin_teachers() from public, anon;
grant execute on function public.admin_teachers() to authenticated;

-- Første gang: den første e-posten på listen (deg) blir administrator.
update public.approved_emails set is_admin = true
where email = (select email from public.approved_emails order by created_at limit 1)
  and not exists (select 1 from public.approved_emails where is_admin);

-- Stopp registrering (både e-post og Google) hvis e-posten ikke er godkjent.
create or replace function public.check_approved_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.approved_emails a where a.email = lower(new.email)) then
    raise exception 'EMAIL_NOT_APPROVED';
  end if;
  return new;
end $$;

drop trigger if exists before_auth_user_created on auth.users;
create trigger before_auth_user_created
  before insert on auth.users
  for each row execute function public.check_approved_email();


-- ---------------------------------------------------------------------
-- 2. AKTIVITETER
--    Alle kan SE aktivitetene. Bare godkjente lærere kan legge til,
--    og bare sine egne kan de endre eller slette. Administratorer kan endre og slette alle.
-- ---------------------------------------------------------------------
create table if not exists public.activities (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  teacher_name text not null,
  title        text not null check (char_length(title) between 1 and 200),
  date         date not null,
  start_time   time,
  end_time     time,
  grade        text,
  location     text,
  description  text check (char_length(description) <= 2000)
);
create index if not exists activities_date_idx on public.activities (date);
alter table public.activities enable row level security;

drop policy if exists "Alle kan se aktiviteter" on public.activities;
create policy "Alle kan se aktiviteter"
  on public.activities for select to anon, authenticated
  using (true);

drop policy if exists "Innloggede kan legge til" on public.activities;
create policy "Innloggede kan legge til"
  on public.activities for insert to authenticated
  with check (auth.uid() = user_id and public.is_approved());

drop policy if exists "Eier kan endre" on public.activities;
create policy "Eier kan endre"
  on public.activities for update to authenticated
  using ((auth.uid() = user_id and public.is_approved()) or public.is_admin())
  with check ((auth.uid() = user_id and public.is_approved()) or public.is_admin());

drop policy if exists "Eier kan slette" on public.activities;
create policy "Eier kan slette"
  on public.activities for delete to authenticated
  using ((auth.uid() = user_id and public.is_approved()) or public.is_admin());


-- ---------------------------------------------------------------------
-- 3. LÆRERPROFILER (navn til chatten)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  full_name  text not null,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

drop policy if exists "Innloggede kan se lærere" on public.profiles;
create policy "Innloggede kan se lærere"
  on public.profiles for select to authenticated
  using (public.is_approved());

drop policy if exists "Eier kan endre egen profil" on public.profiles;
create policy "Eier kan endre egen profil"
  on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- Lag profil automatisk for nye lærere (navn fra skjemaet eller fra Google-kontoen).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      split_part(new.email, '@', 1)
    )
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Profiler for lærere som registrerte seg før chatten fantes.
insert into public.profiles (id, full_name)
select id, coalesce(nullif(raw_user_meta_data ->> 'full_name', ''), nullif(raw_user_meta_data ->> 'name', ''), split_part(email, '@', 1))
from auth.users
on conflict (id) do nothing;


-- ---------------------------------------------------------------------
-- 4. CHAT: gruppechat (recipient_id = null) og private meldinger
-- ---------------------------------------------------------------------
create table if not exists public.messages (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  sender_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  recipient_id uuid references public.profiles (id) on delete cascade,
  body         text not null check (char_length(body) between 1 and 2000)
);
create index if not exists messages_created_idx on public.messages (created_at);
create index if not exists messages_recipient_idx on public.messages (recipient_id);
alter table public.messages enable row level security;

drop policy if exists "Se gruppechat og egne private meldinger" on public.messages;
create policy "Se gruppechat og egne private meldinger"
  on public.messages for select to authenticated
  using (public.is_approved() and (recipient_id is null or sender_id = auth.uid() or recipient_id = auth.uid()));

drop policy if exists "Sende meldinger som seg selv" on public.messages;
create policy "Sende meldinger som seg selv"
  on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and public.is_approved());

-- Admin kan slette meldinger i gruppechatten (men kan ikke lese andres private meldinger).
drop policy if exists "Slette egne meldinger" on public.messages;
create policy "Slette egne meldinger"
  on public.messages for delete to authenticated
  using (sender_id = auth.uid() or (recipient_id is null and public.is_admin()));


-- ---------------------------------------------------------------------
-- 4b. TILGANG FOR NETTSIDEN (Data API)
--     Nye Supabase-prosjekter gir ikke alltid nettsiden tilgang til nye tabeller.
--     Reglene over (RLS) bestemmer fortsatt HVEM som får gjøre hva.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.activities to anon, authenticated;
grant insert, update, delete on public.activities to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, delete on public.messages to authenticated;
-- approved_emails: besøkende får ingenting; innloggede får bare det reglene over tillater (= kun admin).
revoke all on public.approved_emails from anon;
grant select, insert, update, delete on public.approved_emails to authenticated;


-- ---------------------------------------------------------------------
-- 5. SANNTID: siden oppdateres automatisk ved nye aktiviteter og meldinger
-- ---------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.activities;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;


-- ---------------------------------------------------------------------
-- 6. LEGG TIL DEG SELV FØRST!
--    Bytt ut e-posten under med din egen og fjern "--" foran linjen,
--    ellers kan ikke engang du registrere deg.
-- ---------------------------------------------------------------------
-- insert into public.approved_emails (email, note, is_admin) values ('din.epost@gmail.com', 'Administrator', true) on conflict (email) do update set is_admin = true;
