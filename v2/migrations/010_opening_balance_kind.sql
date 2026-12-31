-- A new enum value cannot be used in the transaction that adds it, so it has its own migration.
alter type public.charge_kind add value if not exists 'opening_balance';
