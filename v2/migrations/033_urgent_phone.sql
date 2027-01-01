-- The number owners call about an urgent problem. Signed-in owners see it on the maintenance request page.
alter table public.associations add column urgent_phone text constraint urgent_phone_is_complete check (urgent_phone ~ '^(\+[1-9][0-9]{7,14}|[2-9][0-9]{2}[2-9][0-9]{6})$');
grant update (urgent_phone) on public.associations to authenticated;
