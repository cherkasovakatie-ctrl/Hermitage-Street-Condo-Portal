# Portal v2: database

PostgreSQL schema for Supabase. Stage 1: units, people, invoices, payments, documents. It records and reports; it cannot move money.

- Owners see their own unit. Tenants do not see the owner's account.
- Board and manager access is set per module and needs two-factor sign-in.
- Invoices and payments are voided, never edited or deleted. Every change is logged.
- Late fees and "owners see all balances" are off by default.
- Several associations can sit under one management company.

Test against an empty PostgreSQL 16 database (it is wiped): `TEST_DSN=... python -m pytest v2/tests`

No passwords, keys or real records belong in this repository.
