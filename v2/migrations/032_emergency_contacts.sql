-- Whom to call for each person in an emergency. Only the manager, the board and the person can read it.
alter table public.people add column emergency_name text not null default '', add column emergency_phone text constraint emergency_phone_is_complete check (emergency_phone ~ '^(\+[1-9][0-9]{7,14}|[2-9][0-9]{2}[2-9][0-9]{6})$');
create function public.update_my_emergency_contact(person uuid, new_name text, new_phone text) returns void language plpgsql security definer set search_path = '' as $$ begin
  update public.people set emergency_name = coalesce(trim(new_name),''), emergency_phone = nullif(new_phone,'') where id = person and user_id = (select auth.uid());
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;
revoke all on function public.update_my_emergency_contact(uuid,text,text) from public, anon; grant execute on function public.update_my_emergency_contact(uuid,text,text) to authenticated;
