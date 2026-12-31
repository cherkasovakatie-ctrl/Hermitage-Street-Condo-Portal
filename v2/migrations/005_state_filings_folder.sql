-- Adds a folder for Secretary of State filings, such as the Statement of Information, and tax returns.
alter table public.documents drop constraint documents_folder_check;
alter table public.documents add constraint documents_folder_check check (folder in ('ccrs','bylaws','rules','minutes','budget_report','policy_statement','financials','insurance','contracts','reserve_study','elections','executive_session','unit_file','state_filings','taxes','other'));
