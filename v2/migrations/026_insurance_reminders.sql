-- The day a reminder was last prepared for an insurance certificate. It is cleared when a new certificate is added.
alter table public.vehicles add column reminded_on date;
alter table public.unit_upgrades add column reminded_on date;
