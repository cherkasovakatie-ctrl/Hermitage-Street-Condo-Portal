# Portal v2: database

PostgreSQL schema for Supabase: units, people, invoices, payments, general ledger, budgets, financial statements, documents. It records and reports; it cannot move money.

- Owners see their own unit. Tenants do not see the owner's account.
- Board and manager access is set per module and needs two-factor sign-in.
- Invoices and payments are voided, never edited or deleted. Every change is logged.
- Balance sheet, income statement, budget comparison and check register are computed from the posted ledger.
- The dashboard is on the cash basis and shows every month and year. Months with money in or out show actuals; later months show the budget. The financial statements use the accrual or modified accrual basis.
- Association records are kept permanently. A mistaken upload can be deleted for one day.
- Bank statements, checks, invoices, receipts and tax returns can be shared with owners only after account and tax ID numbers are covered. Tenants open only shared CC&Rs, bylaws and rules.
- Late fees and "owners see all balances" are off by default.
- Several associations can sit under one management company.

Test against an empty PostgreSQL 16 database (it is wiped): `TEST_DSN=... python -m pytest v2/tests`

No passwords, keys or real records belong in this repository.

The website is in `/portal`. `portal/config.js` holds the project address and the publishable key; both are meant to be public. Never add a secret or service-role key.

Website test: also set `POSTGREST` to a PostgREST program. Sign-in and storage are simplified in `tests/local_stack.py`; the API and database rules are real.
