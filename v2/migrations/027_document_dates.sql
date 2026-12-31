-- The end date of a policy or contract, and a fingerprint of the file so the same file is not stored twice.
alter table public.documents add column expires_on date, add column checksum text check (checksum ~ '^[0-9a-f]{64}$');
grant select (expires_on, checksum), insert (expires_on, checksum), update (expires_on) on public.documents to authenticated;
