-- A vehicle that was sold or moved stays on record as inactive, with a note.
alter table public.vehicles add column ended_on date, add column note text not null default '' check (length(note) <= 300);
