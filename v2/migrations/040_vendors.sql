-- Companies and contractors the association works with. Staff only. Passwords are never stored, only where they are kept.
create table public.vendors (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, name text not null check (length(name) between 1 and 120),
  kind text not null default 'other' check (kind in ('insurance','utility','bank','management','legal','accounting','landscaping','cleaning','plumbing','electrical','roofing','painting','garage','general','other')),
  account_no text not null default '', contact_name text not null default '', phone text not null default '', email text not null default '', website text not null default '' check (website = '' or website ~ '^https?://[^\s"<>]+$'),
  login_name text not null default '', password_place text not null default '', license_no text not null default '', insured_until date, ended_on date, note text not null default '' check (length(note) <= 500));
create index on public.vendors (association_id);
alter table public.vendors enable row level security; revoke all on public.vendors from anon, authenticated; grant select, delete on public.vendors to authenticated;
grant insert (association_id,name,kind,account_no,contact_name,phone,email,website,login_name,password_place,license_no,insured_until,ended_on,note), update (name,kind,account_no,contact_name,phone,email,website,login_name,password_place,license_no,insured_until,ended_on,note) on public.vendors to authenticated;
create policy r on public.vendors for select to authenticated using (app.level(association_id,'transactions') >= 1);
create policy i on public.vendors for insert to authenticated with check (app.level(association_id,'transactions') = 2);
create policy u on public.vendors for update to authenticated using (app.level(association_id,'transactions') = 2) with check (app.level(association_id,'transactions') = 2);
create policy d on public.vendors for delete to authenticated using (app.level(association_id,'transactions') = 2);
create trigger audit after insert or update or delete on public.vendors for each row execute function app.audit();
