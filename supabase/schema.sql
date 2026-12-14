create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  title text not null,
  description text not null default '',
  to_invoice text not null default '',
  todo text not null default '',
  amount text not null default '',
  entry_date date not null default current_date,
  invoiced boolean not null default false,
  archived boolean not null default false,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  path text not null,
  file_name text not null,
  mime text not null,
  kind text not null default 'input' check (kind in ('input','output','invoice')),
  created_at timestamptz not null default now()
);

create index if not exists items_entry_date_idx on public.items(entry_date desc);
create index if not exists attachments_item_idx on public.attachments(item_id);

alter table public.customers enable row level security;
alter table public.items enable row level security;
alter table public.attachments enable row level security;

drop policy if exists "auth all" on public.customers;
drop policy if exists "auth all" on public.items;
drop policy if exists "auth all" on public.attachments;
create policy "auth all" on public.customers for all to authenticated using (true) with check (true);
create policy "auth all" on public.items for all to authenticated using (true) with check (true);
create policy "auth all" on public.attachments for all to authenticated using (true) with check (true);

insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "auth files all" on storage.objects;
create policy "auth files all" on storage.objects for all to authenticated
  using (bucket_id = 'files') with check (bucket_id = 'files');

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.customers, public.items, public.attachments to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.customers, public.items, public.attachments;
exception when others then null; end $$;

-- Hardening: only allow-listed accounts, nothing for anon
revoke all on public.customers, public.items, public.attachments from anon;
create or replace function public.is_allowed() returns boolean language sql stable as $$
  select coalesce(auth.jwt() ->> 'email', '') in ('senci.beg@gmail.com', 'dijana.grafika@gmail.com', 'vele.grafika@gmail.com')
$$;
drop policy if exists "auth all" on public.customers;
drop policy if exists "auth all" on public.items;
drop policy if exists "auth all" on public.attachments;
create policy "allowed all" on public.customers for all to authenticated using (public.is_allowed()) with check (public.is_allowed());
create policy "allowed all" on public.items for all to authenticated using (public.is_allowed()) with check (public.is_allowed());
create policy "allowed all" on public.attachments for all to authenticated using (public.is_allowed()) with check (public.is_allowed());
drop policy if exists "auth files all" on storage.objects;
create policy "allowed files all" on storage.objects for all to authenticated
  using (bucket_id = 'files' and public.is_allowed()) with check (bucket_id = 'files' and public.is_allowed());

-- Narudžbe robe: isti model, kind = 'order' (customers = dobavljači)
alter table public.customers add column if not exists kind text not null default 'job' check (kind in ('job','order'));
alter table public.items add column if not exists kind text not null default 'job' check (kind in ('job','order'));
