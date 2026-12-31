-- A phone number is stored as 10 US digits, or as + and the country code for other countries. Incomplete numbers are refused.
update public.people set phone = null where phone !~ '^(\+[1-9][0-9]{7,14}|[2-9][0-9]{2}[2-9][0-9]{6})$';
alter table public.people add constraint phone_is_complete check (phone ~ '^(\+[1-9][0-9]{7,14}|[2-9][0-9]{2}[2-9][0-9]{6})$');
