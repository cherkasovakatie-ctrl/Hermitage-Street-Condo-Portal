-- Account 4000 is called Monthly Dues, here and in every new association.
update public.accounts set name = 'Monthly Dues' where code = '4000' and name = 'Assessment income';
do $$ declare f oid; n int := 0; begin
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('app','public') and p.prokind = 'f' and p.prosrc like '%''4000'',''Assessment income''%' loop
    execute replace(pg_get_functiondef(f), '''4000'',''Assessment income''', '''4000'',''Monthly Dues'''); n := n + 1;
  end loop;
  if n <> 1 then raise exception 'Expected one function with the starting accounts, found %', n; end if;
end $$;
