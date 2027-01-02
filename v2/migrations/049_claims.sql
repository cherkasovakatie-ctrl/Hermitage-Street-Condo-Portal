-- Insurance claims: the loss, the adjuster, damaged items, payments received, a contact log and files. Staff only, with their own permission. Records only, no money moves.
insert into public.role_permissions select id, r::public.member_role, 'claims', case r when 'manager' then 2 else 1 end from public.associations, unnest(array['manager','board']) r on conflict do nothing;
create table public.claims (
  id uuid primary key default gen_random_uuid(), association_id uuid not null references public.associations on delete cascade, unit_id uuid, title text not null check (length(title) between 1 and 120),
  cause text not null default 'other' check (cause in ('water','fire','storm','earthquake','theft','vandalism','injury','vehicle','other')), status text not null default 'open' check (status in ('preparing','open','agreed','closed','denied')),
  lost_on date not null, reported_on date, closed_on date, insurer text not null default '' check (length(insurer) <= 120), policy_no text not null default '' check (length(policy_no) <= 60), claim_no text not null default '' check (length(claim_no) <= 60),
  deductible_cents bigint check (deductible_cents >= 0), agreed_cents bigint check (agreed_cents >= 0),
  adjuster_name text not null default '' check (length(adjuster_name) <= 120), adjuster_company text not null default '' check (length(adjuster_company) <= 120), adjuster_phone text not null default '' check (length(adjuster_phone) <= 40), adjuster_email text not null default '' check (length(adjuster_email) <= 200),
  next_step text not null default '' check (length(next_step) <= 200), next_on date, note text not null default '' check (length(note) <= 1000), created_at timestamptz not null default now(),
  check (reported_on >= lost_on), check (closed_on >= lost_on), unique (association_id,id), foreign key (association_id,unit_id) references public.units (association_id,id));
create table public.claim_items (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, claim_id uuid not null, name text not null check (length(name) between 1 and 120), vendor text not null default '' check (length(vendor) <= 120), bought_on date,
  cost_cents bigint check (cost_cents >= 0), claimed_cents bigint check (claimed_cents >= 0), approved_cents bigint check (approved_cents >= 0), note text not null default '' check (length(note) <= 300), foreign key (association_id,claim_id) references public.claims (association_id,id) on delete cascade);
create table public.claim_payments (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, claim_id uuid not null, paid_on date not null, amount_cents bigint not null check (amount_cents > 0), is_final boolean not null default false, reference text not null default '' check (length(reference) <= 60), note text not null default '' check (length(note) <= 300),
  foreign key (association_id,claim_id) references public.claims (association_id,id) on delete cascade);
create table public.claim_notes (
  id uuid primary key default gen_random_uuid(), association_id uuid not null, claim_id uuid not null, on_date date not null, how text not null default 'call' check (how in ('call','email','letter','visit','other')), who text not null default '' check (length(who) <= 120), note text not null check (length(note) between 1 and 1000), created_at timestamptz not null default now(),
  foreign key (association_id,claim_id) references public.claims (association_id,id) on delete cascade);
create index on public.claims (association_id,unit_id); create index on public.claim_items (association_id,claim_id); create index on public.claim_payments (association_id,claim_id); create index on public.claim_notes (association_id,claim_id);
create unique index one_final_payment on public.claim_payments (claim_id) where is_final;
do $$ declare t text; begin foreach t in array array['claims','claim_items','claim_payments','claim_notes'] loop
  execute format('alter table public.%I enable row level security; revoke all on public.%I from anon, authenticated; grant select, delete on public.%I to authenticated', t, t, t);
  execute format('create policy r on public.%I for select to authenticated using (app.level(association_id,''claims'') >= 1)', t);
  execute format('create policy i on public.%I for insert to authenticated with check (app.level(association_id,''claims'') = 2)', t);
  execute format('create policy u on public.%I for update to authenticated using (app.level(association_id,''claims'') = 2) with check (app.level(association_id,''claims'') = 2)', t);
  execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t);
end loop; foreach t in array array['claim_items','claim_payments','claim_notes'] loop execute format('create policy d on public.%I for delete to authenticated using (app.level(association_id,''claims'') = 2)', t); end loop; end $$;
alter table public.documents add column claim_id uuid, add foreign key (association_id,claim_id) references public.claims (association_id,id) on delete cascade; create index on public.documents (claim_id);
grant select (claim_id), insert (claim_id) on public.documents to authenticated;
-- A claim entered by mistake can be removed for one day. After that it stays as a record.
create policy d on public.claims for delete to authenticated using (app.level(association_id,'claims') = 2 and created_at > now() - interval '1 day' and not exists (select 1 from public.documents d where d.claim_id = claims.id));
grant insert (association_id,unit_id,title,cause,status,lost_on,reported_on,closed_on,insurer,policy_no,claim_no,deductible_cents,agreed_cents,adjuster_name,adjuster_company,adjuster_phone,adjuster_email,next_step,next_on,note), update (unit_id,title,cause,status,lost_on,reported_on,closed_on,insurer,policy_no,claim_no,deductible_cents,agreed_cents,adjuster_name,adjuster_company,adjuster_phone,adjuster_email,next_step,next_on,note) on public.claims to authenticated;
grant insert (association_id,claim_id,name,vendor,bought_on,cost_cents,claimed_cents,approved_cents,note), update (name,vendor,bought_on,cost_cents,claimed_cents,approved_cents,note) on public.claim_items to authenticated;
grant insert (association_id,claim_id,paid_on,amount_cents,is_final,reference,note), update (paid_on,amount_cents,is_final,reference,note) on public.claim_payments to authenticated;
grant insert (association_id,claim_id,on_date,how,who,note), update (on_date,how,who,note) on public.claim_notes to authenticated;
-- Files on a claim follow the claim's permission, not the one for documents.
alter table public.documents drop constraint private_files_are_kept_apart, add constraint private_files_are_kept_apart check (num_nonnulls(unit_project_id,request_id,claim_id) <= 1 and case
  when unit_project_id is not null then access = 'unit' and folder = 'unit_file' and split_part(storage_path,'/',2) = 'renovations' and split_part(storage_path,'/',3) = unit_project_id::text
  when request_id is not null then access = 'unit' and folder = 'unit_file' and (split_part(storage_path,'/',2) = 'inbox' or (split_part(storage_path,'/',2) = 'requests' and split_part(storage_path,'/',3) = request_id::text))
  when claim_id is not null then access = 'board' and folder = 'insurance' and split_part(storage_path,'/',2) = 'claims' and split_part(storage_path,'/',3) = claim_id::text
  else split_part(storage_path,'/',2) not in ('renovations','requests','claims') end);
alter policy r on public.documents using (case when unit_project_id is not null then app.unit_project_access(unit_project_id) >= 2 when request_id is not null then app.request_access(request_id) >= 1 when claim_id is not null then app.level(association_id,'claims') >= 1 else app.level(association_id,'documents') >= 1 or (access = 'members' and app.can_open_shared(association_id, folder)) or (access = 'unit' and app.owned_unit_on(unit_id, coalesce(document_date, created_at::date))) end);
alter policy i on public.documents with check (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null);
alter policy u on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null) with check (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null);
alter policy d on public.documents using (app.level(association_id,'documents') = 2 and unit_project_id is null and request_id is null and claim_id is null and not app.is_permanent(folder, created_at));
create policy claim_file_add on public.documents for insert to authenticated with check (claim_id is not null and app.level(association_id,'claims') = 2);
create policy claim_file_remove on public.documents for delete to authenticated using (claim_id is not null and app.level(association_id,'claims') = 2);
create or replace function app.can_write_documents(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) not in ('renovations','requests','claims') and app.level(split_part(path,'/',1)::uuid,'documents') = 2; exception when invalid_text_representation then return false; end $$;
create function app.can_write_claim_file(path text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return split_part(path,'/',2) = 'claims' and exists (select 1 from public.claims c where c.id = split_part(path,'/',3)::uuid and c.association_id::text = split_part(path,'/',1) and app.level(c.association_id,'claims') = 2); exception when invalid_text_representation then return false; end $$;
revoke all on function app.can_write_claim_file(text) from public, anon; grant execute on function app.can_write_claim_file(text) to authenticated;
create policy claim_files_read on storage.objects for select to authenticated using (bucket_id = 'documents' and app.can_write_claim_file(name));
create policy claim_files_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and app.can_write_claim_file(name));
create policy claim_files_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and app.can_write_claim_file(name));
