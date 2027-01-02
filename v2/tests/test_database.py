import json, os, pathlib, uuid
import psycopg, pytest
ROOT = pathlib.Path(__file__).parent.parent
DSN = os.environ["TEST_DSN"]

class World:
    def __init__(self, c): self.c = c; self.users = {}
    def user(self, name):
        u = str(uuid.uuid4()); self.users[name] = u
        self.root("insert into auth.users(id,email) values (%s,%s)", u, f"{name}@example.test"); return u
    def root(self, q, *a):
        self.c.execute("reset role"); r = self.c.execute(q, a); return r.fetchall() if r.description else r.rowcount
    def found(self, name, title):
        self.root("select set_config('request.jwt.claims',%s,true)", json.dumps({"sub": self.users[name], "aal": "aal2"}))
        return self.root("select public.create_association(%s)", title)[0][0]
    def as_(self, name, q, *a, aal="aal2"):
        self.c.execute("reset role")
        self.c.execute("select set_config('request.jwt.claims',%s,true)", (json.dumps({"sub": self.users[name], "aal": aal}) if name else "",))
        self.c.execute("set local role " + ("authenticated" if name else "anon"))
        r = self.c.execute(q, a); return r.fetchall() if r.description else r.rowcount
    def fails(self, name, q, *a, aal="aal2", match=""):
        self.c.execute("savepoint s")
        with pytest.raises(psycopg.Error, match=match): self.as_(name, q, *a, aal=aal)
        self.c.execute("rollback to savepoint s")

@pytest.fixture(scope="session")
def database():
    with psycopg.connect(DSN, autocommit=True) as c:
        c.execute("drop schema if exists public, app, auth, storage cascade; create schema public")
        c.execute((ROOT / "tests/stub_supabase.sql").read_text()); [c.execute(f.read_text()) for f in sorted((ROOT / "migrations").glob("*.sql"))]

@pytest.fixture
def w(database):
    with psycopg.connect(DSN) as c:
        w = World(c)
        for n in ("kate", "bea", "olga", "omar", "tina", "eve"): w.user(n)
        w.a = w.found("kate", "Test HOA")
        w.b = w.found("eve", "Other HOA")
        w.u = {n: w.as_("kate", "insert into public.units(association_id,label) values (%s,%s) returning id", w.a, n)[0][0] for n in ("1", "2")}
        w.p = {}
        for n, unit, rel, role in (("olga", "1", "owner", "owner"), ("omar", "2", "owner", "owner"), ("tina", "1", "tenant", "tenant"), ("bea", None, None, "board")):
            w.p[n] = w.as_("kate", "insert into public.people(association_id,full_name,email) values (%s,%s,%s) returning id", w.a, n, f"{n}@example.test")[0][0]
            if unit: w.as_("kate", "insert into public.unit_people(association_id,unit_id,person_id,relation,starts_on) values (%s,%s,%s,%s,'2020-01-01')", w.a, w.u[unit], w.p[n], rel)
            w.as_("kate", "insert into public.invitations(association_id,email,role,person_id) values (%s,%s,%s,%s)", w.a, f"{n}@example.test", role, w.p[n])
            assert w.as_(n, "select public.accept_invitations()", aal="aal1")[0][0] == 1
        yield w
        c.rollback()

def charge(w, unit, cents, kind="regular_assessment", due="2026-01-01", parent=None, issued="2026-01-01"):
    return w.as_("kate", "insert into public.invoices(association_id,unit_id,kind,description,amount_cents,due_on,issued_on,parent_id) values (%s,%s,%s,'x',%s,%s,%s,%s) returning id", w.a, w.u[unit], kind, cents, due, issued, parent)[0][0]
def pay(w, unit, cents, on="2026-02-01"):
    return w.as_("kate", "insert into public.payments(association_id,unit_id,amount_cents,received_on,method) values (%s,%s,%s,%s,'check') returning id", w.a, w.u[unit], cents, on)[0][0]
def paid(w, invoice): return w.root("select coalesce(sum(amount_cents),0)::int from public.payment_allocations where invoice_id=%s", invoice)[0][0]

def test_signed_out_visitor_gets_nothing(w):
    for t in ("units", "people", "invoices", "documents", "audit_log"): w.fails(None, f"select * from public.{t}", match="permission denied")
def test_owner_sees_only_own_account(w):
    charge(w, "1", 40000); charge(w, "2", 40000); pay(w, "2", 100)
    assert [r[0] for r in w.as_("olga", "select unit_id from public.invoices", aal="aal1")] == [w.u["1"]]
    assert w.as_("olga", "select * from public.payments", aal="aal1") == []
    assert w.as_("olga", "select full_name from public.people", aal="aal1") == [("olga",)]
def test_tenant_does_not_see_owner_account(w):
    charge(w, "1", 40000); assert w.as_("tina", "select * from public.invoices") == [] and w.as_("tina", "select * from public.balances_by_unit(%s)", w.a) == []
def test_other_association_is_invisible(w):
    charge(w, "1", 40000)
    for t in ("associations where name='Test HOA'", "units", "people where full_name='olga'", "invoices"): assert w.as_("eve", f"select * from public.{t}") == []
    w.fails("eve", "insert into public.units(association_id,label) values (%s,'x')", w.a, match="row-level security")
def test_staff_need_two_factor(w):
    charge(w, "1", 40000)
    assert w.as_("kate", "select * from public.invoices", aal="aal1") == [] and len(w.as_("kate", "select * from public.invoices")) == 1
    w.fails("kate", "insert into public.units(association_id,label) values (%s,'9')", w.a, aal="aal1", match="row-level security")
def test_board_is_read_only_by_default_and_modules_can_be_closed(w):
    charge(w, "1", 40000); assert len(w.as_("bea", "select * from public.invoices")) == 1
    w.fails("bea", "insert into public.payments(association_id,unit_id,amount_cents,received_on,method) values (%s,%s,1,'2026-01-01','cash')", w.a, w.u["1"], match="row-level security")
    w.as_("kate", "update public.role_permissions set level=0 where association_id=%s and role='board' and module='invoices'", w.a)
    assert w.as_("bea", "select * from public.invoices") == []
def test_nobody_can_promote_themselves(w):
    for n in ("bea", "olga"):
        w.fails(n, "insert into public.memberships values (%s,%s,'manager',true)", w.a, w.users[n], match="row-level security")
        assert w.as_(n, "update public.role_permissions set level=2 where association_id=%s", w.a) == 0
        w.fails(n, "insert into public.company_managers values (gen_random_uuid(),%s)", w.users[n], match="permission denied")
def test_owners_can_never_be_given_staff_access(w): w.fails("kate", "insert into public.role_permissions values (%s,'owner','invoices',1)", w.a, match="check constraint")
def test_last_manager_cannot_leave(w): w.fails("kate", "update public.memberships set active=false where association_id=%s and role='manager'", w.a, match="at least one")
def test_removed_person_loses_access_at_once(w):
    charge(w, "1", 40000); w.as_("kate", "update public.memberships set active=false where user_id=%s", w.users["olga"])
    assert w.as_("olga", "select * from public.invoices") == [] and w.as_("olga", "select * from public.units") == []
def test_former_owner_loses_the_unit(w):
    charge(w, "1", 40000); w.root("update public.unit_people set starts_on='2020-01-01', ends_on=current_date-1 where person_id=%s", w.p["olga"]); assert w.as_("olga", "select * from public.invoices") == []
def test_invitation_needs_the_confirmed_address_and_works_once(w):
    w.user("zed"); w.as_("kate", "insert into public.invitations(association_id,email,role) values (%s,'zed@example.test','board')", w.a)
    w.root("update auth.users set email_confirmed_at=null where id=%s", w.users["zed"]); assert w.as_("zed", "select public.accept_invitations()")[0][0] == 0
    w.root("update auth.users set email_confirmed_at=now() where id=%s", w.users["zed"]); assert [w.as_("zed", "select public.accept_invitations()")[0][0] for _ in "12"] == [1, 0]
def test_payment_goes_to_assessments_before_fees(w):
    w.as_("kate", "update public.associations set late_fees_enabled=true where id=%s", w.a)
    a = charge(w, "1", 40000); f = charge(w, "1", 4000, "late_fee", "2026-01-20", a, "2026-01-20"); b = charge(w, "1", 40000, due="2026-02-01")
    pay(w, "1", 60000); assert (paid(w, a), paid(w, b), paid(w, f)) == (40000, 20000, 0)
    pay(w, "1", 24000, "2026-02-03"); assert (paid(w, b), paid(w, f)) == (40000, 4000)
def test_credit_is_used_by_the_next_invoice_and_void_releases_it(w):
    p = pay(w, "1", 50000); a = charge(w, "1", 40000); assert paid(w, a) == 40000
    w.as_("kate", "update public.payments set voided_at=now(), void_reason='bounced' where id=%s", p); assert paid(w, a) == 0
    assert w.as_("olga", "select balance_cents::int from public.balances_by_unit(%s)", w.a) == [(40000,)]
def test_late_fee_limits(w):
    q = "insert into public.invoices(association_id,unit_id,kind,description,amount_cents,due_on,issued_on,parent_id) values (%s,%s,'late_fee','x',%s,'2026-01-20',%s,%s)"
    a = charge(w, "1", 40000); w.fails("kate", q, w.a, w.u["1"], 4000, "2026-01-20", a, match="turned off")
    w.as_("kate", "update public.associations set late_fees_enabled=true where id=%s", w.a)
    w.fails("kate", q, w.a, w.u["1"], 4001, "2026-01-20", a, match="10 percent"); w.fails("kate", q, w.a, w.u["1"], 4000, "2026-01-16", a, match="not delinquent")
    w.as_("kate", q, w.a, w.u["1"], 4000, "2026-01-17", a); w.fails("kate", q, w.a, w.u["1"], 100, "2026-02-20", a, match="one_late_fee")
    fine = charge(w, "1", 10000, "fine"); w.fails("kate", q, w.a, w.u["1"], 1000, "2026-03-01", fine, match="never to fines")
def test_records_are_voided_not_edited_or_deleted(w):
    i = charge(w, "1", 40000); p = pay(w, "1", 100)
    w.fails("kate", "update public.invoices set amount_cents=1 where id=%s", i, match="cannot be edited"); w.fails("kate", "update public.payments set amount_cents=1 where id=%s", p, match="cannot be edited")
    w.fails("kate", "delete from public.invoices where id=%s", i, match="permission denied"); w.fails("kate", "delete from public.payments where id=%s", p, match="permission denied")
def test_audit_log_records_and_cannot_be_changed(w):
    i = charge(w, "1", 40000); assert w.as_("kate", "select user_id::text, action from public.audit_log where table_name='invoices' and new_row->>'id'=%s", str(i)) == [(w.users["kate"], "insert")]
    w.fails("kate", "delete from public.audit_log", match="permission denied"); w.fails("kate", "update public.audit_log set action='x'", match="permission denied"); assert w.as_("bea", "select * from public.audit_log") == []
def test_all_balances_only_when_switched_on(w):
    charge(w, "1", 40000); charge(w, "2", 30000); q = "select label from public.balances_by_unit(%s)"
    assert w.as_("olga", q, w.a) == [("1",)]; w.as_("kate", "update public.associations set owners_see_all_balances=true where id=%s", w.a)
    assert w.as_("olga", q, w.a) == [("1",), ("2",)] and w.as_("eve", q, w.a) == [] and w.as_("tina", q, w.a) == []
def test_documents_by_audience(w):
    q = "insert into public.documents(association_id,folder,title,access,unit_id,storage_path) values (%s,%s,%s,%s,%s,%s)"
    for f, t, a, u in (("ccrs", "CC&Rs", "members", None), ("contracts", "Draft", "board", None), ("unit_file", "Two", "unit", w.u["2"])): w.as_("kate", q, w.a, f, t, a, u, f"{w.a}/{t}")
    s = lambda n: {r[0] for r in w.as_(n, "select title from public.documents")}
    assert s("olga") == {"CC&Rs"} and s("omar") == {"CC&Rs", "Two"} and s("bea") == {"CC&Rs", "Draft", "Two"} and s("eve") == set()
    w.fails("kate", q, w.a, "executive_session", "Secret", "members", None, f"{w.a}/s", match="check constraint")
def test_recurring_invoices_are_issued_once(w):
    w.as_("kate", "insert into public.recurring_charges(association_id,unit_id,kind,description,amount_cents,first_due_on) values (%s,%s,'regular_assessment','Dues',40000,(date_trunc('month',current_date)-interval '2 months')::date)", w.a, w.u["1"])
    q = "select public.issue_recurring(%s,current_date)"; assert [w.as_("kate", q, w.a)[0][0] for _ in "12"] == [3, 0]; w.fails("bea", q, w.a, match="Not allowed"); w.fails("olga", q, w.a, match="Not allowed")
def test_records_cannot_mix_associations(w):
    x = w.as_("eve", "insert into public.units(association_id,label) values (%s,'1') returning id", w.b)[0][0]
    w.fails("kate", "insert into public.invoices(association_id,unit_id,kind,description,amount_cents,due_on) values (%s,%s,'fine','x',1,'2026-01-01')", w.a, x, match="foreign key")
def test_owner_updates_only_own_contact(w):
    q = "select public.update_my_contact(%s,'new@example.test','8186410100','PO Box 1','email',false)"; w.as_("olga", q, w.p["olga"], aal="aal1"); w.fails("olga", q, w.p["omar"], match="Not allowed")
def test_company_manager_sees_all_its_associations(w):
    w.user("mia"); c = w.root("insert into public.companies(name) values ('Co') returning id")[0][0]; w.root("insert into public.company_managers values (%s,%s)", c, w.users["mia"]); w.root("update public.associations set company_id=%s where id=%s", c, w.a)
    assert w.as_("mia", "select name from public.associations") == [("Test HOA",)] and w.as_("mia", "select label from public.units order by 1") == [("1",), ("2",)]
def test_every_table_is_protected(w): assert w.root("select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity") == []
def test_files_follow_the_document_rules(w):
    put = "insert into storage.objects(bucket_id,name) values ('documents',%s)"; ls = lambda n: {r[0].split("/")[1] for r in w.as_(n, "select name from storage.objects")}
    for t, a, u in (("rules", "members", None), ("draft", "board", None), ("two", "unit", w.u["2"])):
        w.as_("kate", put, f"{w.a}/{t}"); w.as_("kate", "insert into public.documents(association_id,folder,title,access,unit_id,storage_path) values (%s,'rules',%s,%s,%s,%s)", w.a, t, a, u, f"{w.a}/{t}")
    assert ls("olga") == {"rules"} and ls("omar") == {"rules", "two"} and ls("tina") == {"rules"} and ls("eve") == set() and ls(None) == set()
    for n in ("olga", "bea", "eve"): w.fails(n, put, f"{w.a}/x", match="row-level security")
    w.fails("kate", put, f"{w.b}/x", match="row-level security"); w.fails("kate", put, "nonsense/x", match="row-level security")
    w.fails("kate", "insert into public.documents(association_id,folder,title,access,storage_path) values (%s,'other','x','members',%s)", w.a, f"{w.b}/x", match="file_belongs")
def test_visitors_cannot_create_associations(w): w.fails("olga", "select public.create_association('Mine')", match="permission denied")
def acct(w, code): return str(w.root("select id from public.accounts where association_id=%s and code=%s", w.a, code)[0][0])
def post(w, who, dr, cr, d=500, c=500, aal="aal2"): return w.as_(who, "select public.post_entry(%s,'2026-01-05','Water bill','77',%s)", w.a, json.dumps([{"account": acct(w, dr), "debit": d, "credit": 0}, {"account": acct(w, cr), "debit": 0, "credit": c}]), aal=aal)[0][0]
GL = "select source,entry,reference,account,debit_cents::int,credit_cents::int from public.general_ledger(%s)"
def test_ledger_always_balances(w):
    charge(w, "1", 40000); pay(w, "1", 30000); post(w, "kate", "6020", "1000"); r = w.as_("kate", GL, w.a)
    assert len(r) == 6 and sum(x[4] for x in r) == sum(x[5] for x in r) == 70500
    w.c.execute("savepoint s")
    with pytest.raises(psycopg.Error, match="must be equal"): post(w, "kate", "6020", "1000", 500, 499)
    w.c.execute("rollback to savepoint s")
def test_only_managers_post_entries_and_entries_are_voided_not_edited(w):
    e = post(w, "kate", "6020", "1000")
    for n, l in (("bea", "aal2"), ("olga", "aal2"), ("eve", "aal2"), ("kate", "aal1")): w.fails(n, "select public.post_entry(%s,'2026-01-05','x','','[]')", w.a, aal=l, match="Not allowed")
    w.fails("kate", "update public.entries set description='y' where id=%s", e, match="permission denied"); w.fails("kate", "delete from public.entries", match="permission denied"); w.fails("kate", "update public.entry_lines set debit_cents=1", match="permission denied")
    assert w.as_("bea", "update public.entries set voided_at=now(), void_reason='x' where id=%s", e) == 0
    w.as_("kate", "update public.entries set voided_at=now(), void_reason='x' where id=%s", e); assert w.as_("kate", GL, w.a) == []
def test_owner_ledger_has_totals_and_names_no_unit(w):
    charge(w, "1", 40000); charge(w, "2", 30000); pay(w, "2", 100); post(w, "kate", "6020", "1000"); r = w.as_("olga", GL, w.a, aal="aal1")
    assert ("invoice", "Charges billed to owners", "", "1200 Assessments receivable", 70000, 0) in r and not any("Unit" in x[1] + x[2] for x in r) and len(r) == 6
    assert w.as_("tina", GL, w.a) == [] and w.as_("eve", GL, w.a) == [] and w.as_("kate", GL, w.a, aal="aal1") == []
def test_payment_backup_is_never_shared_with_owners(w):
    p = pay(w, "1", 100); e = post(w, "kate", "6020", "1000"); q = "insert into public.documents(association_id,folder,title,access,storage_path,payment_id,entry_id,numbers_covered) values (%s,'backup',%s,%s,%s,%s,%s,true)"
    w.fails("kate", q, w.a, "check", "members", f"{w.a}/1", p, None, match="payment_backup_is_private"); w.as_("kate", q, w.a, "check", "board", f"{w.a}/1", p, None); w.as_("kate", q, w.a, "bill", "members", f"{w.a}/2", None, e)
    assert w.as_("olga", "select title from public.documents") == [("bill",)]
def split(w, who, *parts, unit="1", on="2026-02-01", aal="aal2"): return w.as_(who, "select public.record_payment(%s,%s,'check','101',%s)", w.u[unit], on, json.dumps([{"kind": k, "amount": c} for k, c in parts]), aal=aal)[0][0]
def test_split_payment_of_dues_and_ev_charging(w):
    d = charge(w, "1", 50000); e = charge(w, "1", 7500, "ev_charging"); p = split(w, "kate", ("regular_assessment", 50000), ("ev_charging", 7500))
    assert (paid(w, d), paid(w, e)) == (50000, 7500) and w.root("select amount_cents::int from public.payments where id=%s", p) == [(57500,)]
    r = w.as_("kate", GL, w.a); assert ("payment", "Payment received", "Unit 1, 101", "1000 Operating cash", 57500, 0) in r and ("payment", "Payment received: ev charging", "Unit 1, 101", "1200 Assessments receivable", 0, 7500) in r
    assert ("invoice", "x", "Unit 1", "4310 EV charging income", 0, 7500) in r and sum(x[4] for x in r) == sum(x[5] for x in r) == 115000
    assert sum(x[4] for x in w.as_("omar", GL, w.a)) == sum(x[5] for x in w.as_("omar", GL, w.a)) == 115000 and len(w.as_("olga", "select * from public.payment_splits")) == 2 and w.as_("omar", "select * from public.payment_splits") == []
def test_split_is_respected_when_older_dues_are_unpaid_and_extra_money_is_used(w):
    old = charge(w, "1", 50000); new = charge(w, "1", 50000, due="2026-02-01"); e = charge(w, "1", 7500, "ev_charging"); split(w, "kate", ("regular_assessment", 50000), ("ev_charging", 7500)); assert (paid(w, old), paid(w, new), paid(w, e)) == (50000, 0, 7500)
    split(w, "kate", ("ev_charging", 1000), on="2026-02-02"); assert paid(w, new) == 1000
def test_split_payment_limits(w):
    for n, l in (("bea", "aal2"), ("olga", "aal2"), ("eve", "aal2"), ("kate", "aal1")):
        w.c.execute("savepoint s")
        with pytest.raises(psycopg.Error, match="Not allowed"): split(w, n, ("ev_charging", 1), aal=l)
        w.c.execute("rollback to savepoint s")
    for parts, m in (((("late_fee", 100),), "check constraint"), ((("ev_charging", 1), ("ev_charging", 1)), "each charge type once"), ((("ev_charging", 5), ("reimbursement", -1)), "check constraint"), ((), "null value")):
        w.c.execute("savepoint s")
        with pytest.raises(psycopg.Error, match=m): split(w, "kate", *parts)
        w.c.execute("rollback to savepoint s")
def test_recurring_charges_are_dated_by_due_date(w):
    w.as_("kate", "insert into public.recurring_charges(association_id,unit_id,kind,description,amount_cents,first_due_on) values (%s,%s,'ev_charging','EV',7500,date_trunc('month',current_date)::date)", w.a, w.u["1"]); w.as_("kate", "select public.issue_recurring(%s,current_date)", w.a)
    assert w.as_("kate", "select distinct entry_date = date_trunc('month',current_date)::date from public.general_ledger(%s)", w.a) == [(True,)]
DOC = "insert into public.documents(association_id,folder,title,access,storage_path,numbers_covered) values (%s,%s,%s,%s,%s,%s) returning id"
def test_records_become_permanent_after_a_day(w):
    ids = {}
    for f in ("minutes", "bank_statements", "other"):
        w.as_("kate", "insert into storage.objects(bucket_id,name) values ('documents',%s)", f"{w.a}/{f}"); ids[f] = w.as_("kate", DOC, w.a, f, f, "board", f"{w.a}/{f}", False)[0][0]
    fresh = w.as_("kate", DOC, w.a, "minutes", "wrong file", "board", f"{w.a}/new", False)[0][0]; w.root("alter table public.documents disable trigger user"); w.root("update public.documents set created_at = created_at - interval '9 years' where title <> 'wrong file'"); w.root("alter table public.documents enable trigger user")
    assert [w.as_("kate", "delete from storage.objects where name=%s", f"{w.a}/{f}") for f in ids] == [0, 0, 1] and [w.as_("kate", "delete from public.documents where id=%s", i) for i in ids.values()] == [0, 0, 1]
    assert w.as_("kate", "delete from public.documents where id=%s", fresh) == 1
    w.fails("kate", "update public.documents set folder='other' where id=%s", ids["minutes"], match="kept permanently"); w.fails("kate", "update public.documents set storage_path='x' where id=%s", ids["minutes"], match="permission denied"); w.fails("kate", "update public.documents set created_at=now() where id=%s", ids["minutes"], match="permission denied")
    assert w.as_("kate", "update public.documents set access='members' where id=%s", ids["minutes"]) == 1 and w.as_("olga", "select title from public.documents", aal="aal1") == [("minutes",)]
def test_sensitive_records_need_numbers_covered(w):
    for f in ("bank_statements", "canceled_checks", "receipts", "reimbursements", "vendor_invoices", "taxes", "backup"): w.fails("kate", DOC, w.a, f, "x", "members", f"{w.a}/{f}", False, match="numbers_covered"); w.as_("kate", DOC, w.a, f, "x", "members", f"{w.a}/{f}", True)
def test_tenants_open_only_governing_documents(w):
    for f in ("rules", "minutes", "financials", "bank_statements"): w.as_("kate", "insert into storage.objects(bucket_id,name) values ('documents',%s)", f"{w.a}/{f}"); w.as_("kate", DOC, w.a, f, f, "members", f"{w.a}/{f}", True)
    for q in ("select title from public.documents", "select split_part(name,'/',2) from storage.objects"):
        s = lambda n: {r[0] for r in w.as_(n, q, aal="aal1")}; assert s("tina") == {"rules"} and s("olga") == {"rules", "minutes", "financials", "bank_statements"} and s("eve") == set()
def test_budgets_and_accounts_are_readable_by_owners_only(w):
    q = "insert into public.budgets values (%s,2026,%s,12000)"; w.as_("kate", q, w.a, acct(w, "6020"))
    for n in ("bea", "olga", "eve"): w.fails(n, "insert into public.budgets values (%s,2026,%s,1)", w.a, acct(w, "6000"), match="row-level security")
    r = lambda n, l="aal1": len(w.as_(n, "select * from public.budgets", aal=l)); assert (r("olga"), r("tina"), r("eve"), r("bea", "aal2")) == (1, 0, 0, 1); assert len(w.as_("olga", "select * from public.accounts where association_id=%s", w.a, aal="aal1")) == 33 and w.as_("tina", "select * from public.accounts") == []
def test_opening_balance_is_not_income_and_is_paid_like_dues(w):
    e = charge(w, "1", 7500, "ev_charging", due="2025-01-01"); o = charge(w, "1", 30000, "opening_balance"); pay(w, "1", 30000); assert (paid(w, o), paid(w, e)) == (30000, 0)
    assert ("invoice", "x", "Unit 1", "3000 Operating fund balance", 0, 30000) in w.as_("kate", GL, w.a)

def test_received_by_month_names_only_the_owners_own_unit(w):
    split = json.dumps([{"kind": "regular_assessment", "amount": 50000}, {"kind": "ev_charging", "amount": 7500}]); w.as_("kate", "select public.record_payment(%s,'2026-03-04','check','',%s)", w.u["1"], split); pay(w, "2", 30000)
    q = "select unit_id, kind, sum(amount_cents)::int from public.received_by_month(%s) group by 1,2"; r = lambda n, l="aal1": set(w.as_(n, q, w.a, aal=l))
    assert r("kate", "aal2") == {(w.u["1"], "dues", 50000), (w.u["1"], "ev_charging", 7500), (w.u["2"], "dues", 30000)} == r("bea", "aal2")
    assert r("omar") == {(None, "dues", 50000), (None, "ev_charging", 7500), (w.u["2"], "dues", 30000)} and r("tina") == r("eve", "aal2") == r("kate") == set()
    w.fails(None, q, w.a, match="permission denied")
def test_only_unused_expense_accounts_can_be_deleted(w):
    q = "delete from public.accounts where id=%s"; assert w.as_("kate", q, acct(w, "7040")) == 1 and w.as_("kate", q, acct(w, "1200")) == 0 and w.as_("bea", q, acct(w, "7030")) == 0 and w.as_("olga", q, acct(w, "7030"), aal="aal1") == 0
    post(w, "kate", "6020", "1000"); w.fails("kate", q, acct(w, "6020"), match="foreign key")
def test_dashboard_choice_is_private(w):
    q = "insert into public.preferences(dashboard_period) values (%s)"; w.as_("olga", q, "back:1", aal="aal1"); w.as_("kate", q, "all"); r = lambda n: w.as_(n, "select dashboard_period from public.preferences", aal="aal1")
    assert (r("olga"), r("kate"), r("omar")) == ([("back:1",)], [("all",)], []) and w.as_("omar", "update public.preferences set dashboard_period='all'") == 0
    w.fails("omar", "insert into public.preferences(user_id) values (%s)", w.users["bea"], match="row-level security"); w.fails("omar", q, "x", match="check constraint"); w.fails(None, "select * from public.preferences", match="permission denied")
def test_budget_months_and_bank_accounts(w):
    q = "insert into public.budgets values (%s,2027,%s,360000,%s)"; w.as_("kate", q, w.a, acct(w, "6000"), [7, 12])
    for bad in ([], [0], [13], [7, 7], list(range(1, 13))): w.fails("kate", q, w.a, acct(w, "6020"), bad, match="check constraint")
    assert w.root("select code from public.accounts where association_id=%s and is_cash order by 1", w.a) == [("1000",), ("1100",)]
    w.fails("kate", "insert into public.accounts(association_id,code,name,kind,is_cash) values (%s,'6999','x','expense',true)", w.a, match="cash_is_an_asset")
def test_special_assessments_are_kept_apart_from_dues(w):
    charge(w, "1", 700000, "special_assessment"); assert any(r[3:] == ("4010 Special assessment income", 0, 700000) for r in [(*x[:3], *x[3:]) for x in w.as_("kate", GL, w.a)])
    w.as_("kate", "select public.record_payment(%s,'2026-06-04','check','',%s)", w.u["1"], json.dumps([{"kind": "special_assessment", "amount": 700000}])); assert w.as_("omar", "select unit_id, kind, amount_cents from public.received_by_month(%s)", w.a, aal="aal1") == [(None, "special_assessment", 700000)]
def test_incomplete_phone_numbers_are_refused(w):
    q = "update public.people set phone=%s where association_id=%s"
    for good in ("8186410142", "+380441234567", None): assert w.as_("kate", q, good, w.a) > 0
    for bad in ("818641", "(818) 641-0142", "1186410142", "+38", ""): w.fails("kate", q, bad, w.a, match="phone_is_complete")
def test_new_owner_sees_only_their_own_period(w):
    w.root("alter table public.unit_people disable trigger user"); link = "update public.unit_people set starts_on=%s, ends_on=%s where unit_id=%s and person_id=%s"
    w.root(link, "2020-01-01", None, w.u["1"], w.p["olga"]); w.root("insert into public.unit_people values (%s,%s,%s,'owner','2026-03-01',null)", w.a, w.u["1"], w.p["omar"])
    old = charge(w, "1", 40000, due="2026-02-01"); new = charge(w, "1", 50000, due="2026-03-01"); pay(w, "1", 10000, "2026-02-05"); pay(w, "1", 50000, "2026-03-05")
    for d, t in (("2026-02-01", "old letter"), ("2026-03-02", "new letter")): w.as_("kate", "insert into storage.objects(bucket_id,name) values ('documents',%s)", f"{w.a}/{t}"); w.as_("kate", "insert into public.documents(association_id,unit_id,folder,title,document_date,access,storage_path) values (%s,%s,'unit_file',%s,%s,'unit',%s)", w.a, w.u["1"], t, d, f"{w.a}/{t}")
    see = lambda n: (w.as_(n, "select id from public.invoices where unit_id=%s order by due_on", w.u["1"], aal="aal1"), w.as_(n, "select amount_cents::int from public.payments where unit_id=%s order by received_on", w.u["1"], aal="aal1"), [r[0] for r in w.as_(n, "select title from public.documents where unit_id=%s order by title", w.u["1"], aal="aal1")], dict(w.as_(n, "select label,balance_cents::int from public.balances_by_unit(%s)", w.a, aal="aal1"))["1"])
    assert see("omar") == ([(new,)], [(50000,)], ["new letter"], 0) and see("olga") == ([(old,), (new,)], [(10000,), (50000,)], ["new letter", "old letter"], 30000)
    m = {(str(a), b): c for a, b, _, c in w.as_("omar", "select * from public.received_by_month(%s)", w.a, aal="aal1")}; assert m == {("2026-02-01", None): 10000, ("2026-03-01", w.u["1"]): 50000}
    assert w.as_("omar", "select count(*) from storage.objects", aal="aal1") == [(1,)] and dict(w.as_("kate", "select label,balance_cents::int from public.balances_by_unit(%s)", w.a))["1"] == 30000
    w.root(link, "2020-01-01", "2026-02-28", w.u["1"], w.p["olga"]); assert w.as_("olga", "select * from public.invoices", aal="aal1") == []; assert w.p["olga"] not in {r[0] for r in w.as_("omar", "select person_id from public.unit_people where unit_id=%s", w.u["1"], aal="aal1")}
def test_only_directors_sign_reviews(w):
    q = "insert into public.review_signoffs(association_id,month,item) values (%s,'2026-01-01',%s)"; w.as_("bea", q, w.a, "a")
    for n, l in (("kate", "aal2"), ("olga", "aal2"), ("bea", "aal1"), ("eve", "aal2")): w.fails(n, q, w.a, "b", aal=l, match="row-level security")
    w.fails("bea", "insert into public.review_signoffs(association_id,month,item,user_id) values (%s,'2026-01-01','b',%s)", w.a, w.users["kate"], match="permission denied"); w.fails("bea", "insert into public.review_signoffs(association_id,month,item) values (%s,'2099-01-01','b')", w.a, match="row-level security")
    r = "insert into public.review_months values (%s,'2026-01-01','2026-02-10')"; w.fails("bea", r, w.a, match="row-level security"); w.as_("kate", r, w.a)
    w.fails("bea", q, w.a, "b", match="row-level security"); assert w.as_("bea", "delete from public.review_signoffs") == 0; assert w.as_("olga", "select * from public.review_signoffs", aal="aal1") == [] and len(w.as_("kate", "select * from public.review_signoffs")) == 1
    w.as_("kate", "update public.memberships set is_treasurer=true where role='board' and association_id=%s", w.a); w.fails("kate", "update public.memberships set is_treasurer=true where role='owner' and association_id=%s", w.a, match="treasurer_is_a_director")
def test_upgrades_and_laws(w):
    q = "insert into public.unit_upgrades(association_id,unit_id,kind,place) values (%s,%s,'ev_charger','common')"; w.as_("kate", q, w.a, w.u["1"]); w.fails("bea", q, w.a, w.u["1"], match="row-level security")
    n = lambda t, u: len(w.as_(u, f"select * from public.{t}", aal="aal1")); assert (n("unit_upgrades", "olga"), n("unit_upgrades", "omar"), n("unit_upgrades", "tina")) == (1, 0, 0)
    assert (n("law_updates", "olga"), n("law_updates", "tina")) == (17, 0); assert w.as_("olga", "update public.law_updates set progress='done'", aal="aal1") == 0; w.fails("kate", "update public.law_updates set url='javascript:x' where association_id=%s", w.a, match="check constraint")
def test_access_codes_stay_out_of_reach_and_out_of_the_log(w):
    save = "select public.save_access_code(%s,%s,'Gate','',%s)"; k = w.as_("kate", save, w.a, None, "4821")[0][0]; show = "select public.show_access_code(%s)"
    for n in ("olga", "omar"): assert w.as_(n, show, k, aal="aal1") == [("4821",)]
    assert w.as_("bea", show, k) == [("4821",)]
    for n, l in (("tina", "aal1"), ("eve", "aal2"), ("kate", "aal1")): w.fails(n, show, k, aal=l, match="permission")
    w.fails(None, show, k, match="permission denied"); w.fails("bea", save, w.a, None, "1", match="permission"); w.fails("eve", save, w.b, k, "1", match="no longer exists"); w.fails("kate", "select * from app.access_code_values", match="permission denied")
    log = w.root("select action,coalesce(old_row::text,'')||coalesce(new_row::text,'') from public.audit_log where table_name='access_codes'"); assert [x[0] for x in log].count("view") == 3 and not any("4821" in x[1] for x in log)
    w.as_("kate", save, w.a, k, ""); assert w.as_("kate", show, k) == [("4821",)]; w.as_("kate", save, w.a, k, "77"); assert w.as_("kate", show, k) == [("77",)]; w.root("update public.memberships set active=false where user_id=%s", w.users["olga"]); w.fails("olga", show, k, aal="aal1", match="permission")
def test_vehicles_follow_the_people_an_owner_can_see(w):
    q = "insert into public.vehicles(association_id,unit_id,person_id,model,is_ev) values (%s,%s,%s,%s,true)"; w.as_("kate", q, w.a, w.u["1"], w.p["tina"], "Tenant car"); w.as_("kate", q, w.a, w.u["1"], w.p["olga"], "Owner car"); w.fails("bea", q, w.a, w.u["1"], w.p["tina"], "x", match="row-level security")
    e = "update public.vehicles set ended_on=%s, ended_year_only=true where model='Owner car'"; assert w.as_("kate", e, "2022-01-01") == 1; w.fails("kate", e, "2022-06-15", match="vehicles_year_only_check"); w.fails("kate", e, None, match="vehicles_year_only_check")
    n = lambda u, l="aal1": len(w.as_(u, "select * from public.vehicles", aal=l)); assert (n("olga"), n("omar"), n("tina"), n("bea", "aal2"), n("eve", "aal2")) == (2, 0, 0, 2, 0)
    w.root("alter table public.unit_people disable trigger user"); w.root("update public.unit_people set ends_on='2026-01-31' where unit_id=%s", w.u["1"]); w.root("insert into public.unit_people values (%s,%s,%s,'owner','2026-02-01',null)", w.a, w.u["1"], w.p["omar"]); assert (n("olga"), n("omar"), n("bea", "aal2")) == (0, 0, 2)
def test_invoice_deliveries(w):
    i = charge(w, "1", 50000); q = "insert into public.invoice_deliveries(association_id,invoice_id,recipients) values (%s,%s,'a@b.co')"; w.as_("kate", q, w.a, i)
    for n, l in (("bea", "aal2"), ("olga", "aal1"), ("eve", "aal2")): w.fails(n, q, w.a, i, aal=l, match="row-level security")
    w.fails("eve", q, w.b, i, match="row-level security"); assert len(w.as_("bea", "select * from public.invoice_deliveries")) == 1 and w.as_("olga", "select * from public.invoice_deliveries", aal="aal1") == []; w.fails("kate", "delete from public.invoice_deliveries", match="permission denied")
def test_only_owners_can_live_elsewhere(w):
    q = "update public.unit_people set lives_here=false where unit_id=%s and relation=%s"; assert w.as_("kate", q, w.u["1"], "owner") == 1; w.fails("kate", q, w.u["1"], "tenant", match="only_owners_live_elsewhere"); assert w.as_("bea", q, w.u["1"], "owner") == 0; w.fails("kate", "update public.units set bedrooms=99 where id=%s", w.u["1"], match="bedrooms")
def test_maintenance_requests_rules(w):
    q = "insert into public.maintenance_requests(association_id,unit_id,title) values (%s,%s,'Leak') returning id"; i = w.as_("olga", q, w.a, w.u["1"], aal="aal1")[0][0]
    for n, l in (("omar", "aal1"), ("tina", "aal1"), ("eve", "aal2"), ("bea", "aal2")): w.fails(n, q, w.a, w.u["1"], aal=l, match="row-level security")
    see = lambda n, l="aal1": len(w.as_(n, "select * from public.maintenance_requests", aal=l)); assert (see("olga"), see("omar"), see("tina"), see("bea", "aal2"), see("eve", "aal2")) == (1, 0, 0, 1, 0)
    w.fails("olga", "insert into public.maintenance_requests(association_id,unit_id,title,status) values (%s,%s,'x','done')", w.a, w.u["1"], aal="aal1", match="permission denied"); st = "update public.maintenance_requests set status=%s where id=%s"; w.fails("olga", st, "done", i, aal="aal1", match="only withdraw"); assert w.as_("bea", st, "done", i) == 0; w.as_("kate", st, "in_review", i); w.fails("kate", "update public.maintenance_requests set title='x' where id=%s", i, match="permission denied")
    n = "insert into public.request_notes(association_id,request_id,body) values (%s,%s,'hi')"; w.as_("olga", n, w.a, i, aal="aal1"); w.as_("bea", n, w.a, i)
    for u, l in (("omar", "aal1"), ("tina", "aal1"), ("eve", "aal2")): w.fails(u, n, w.a, i, aal=l, match="row-level security")
    assert len(w.as_("olga", "select * from public.request_notes", aal="aal1")) == 2 and w.as_("tina", "select * from public.request_notes", aal="aal1") == []; assert w.as_("olga", st, "withdrawn", i, aal="aal1") == 1; w.fails("olga", st, "withdrawn", i, aal="aal1", match="only withdraw"); assert w.root("select closed_at is not null from public.maintenance_requests")[0][0]
def test_emergency_contacts_are_private(w):
    q = "select public.update_my_emergency_contact(%s,'Ann','8185550199')"; w.as_("olga", q, w.p["olga"], aal="aal1")
    for n in ("omar", "tina"): w.fails(n, q, w.p["olga"], aal="aal1", match="Not allowed")
    s = "select emergency_name from public.people where id=%s"; assert w.as_("bea", s, w.p["olga"]) == [("Ann",)] and w.as_("omar", s, w.p["olga"], aal="aal1") == [] and w.as_("tina", s, w.p["olga"], aal="aal1") == []
def test_request_survives_removing_its_submitter(w):
    w.as_("olga", "insert into public.maintenance_requests(association_id,unit_id,title) values (%s,%s,'Leak')", w.a, w.u["1"], aal="aal1"); w.root("update public.maintenance_requests set submitted_by=null"); assert w.root("select count(*) from public.maintenance_requests where submitted_by is null") == [(1,)]


def test_building_details_are_read_by_owners_and_changed_by_staff(w):
    w.as_("kate", "insert into public.building_facts(association_id,topic,label,value) values (%s,'materials','Roof','Flat')", w.a); p = w.as_("kate", "insert into public.building_projects(association_id,title,finished_on,year_only) values (%s,'Roof','2018-01-01',true) returning id", w.a)[0][0]
    for t in ("building_facts", "building_projects"):
        assert len(w.as_("olga", f"select * from public.{t}")) == 1 and w.as_("eve", f"select * from public.{t}") == [] and w.as_("tina", f"select * from public.{t}") == [] and w.as_("kate", f"select * from public.{t}", aal="aal1") == []
        assert w.as_("olga", f"delete from public.{t}") == 0
    w.fails("olga", "insert into public.building_facts(association_id,topic,label,value) values (%s,'materials','Walls','x')", w.a, match="row-level"); w.fails("kate", "insert into public.building_projects(association_id,title,year_only) values (%s,'x',true)", w.a)
    d = w.as_("kate", "insert into public.documents(association_id,folder,title,storage_path,project_id) values (%s,'contracts','Roof contract',%s,%s) returning id", w.a, f"{w.a}/roof.pdf", p)[0][0]; w.as_("kate", "delete from public.building_projects where id=%s", p); assert w.root("select project_id from public.documents where id=%s", d) == [(None,)]

def test_maintenance_reminders_are_read_by_owners_and_changed_by_staff(w):
    new = "insert into public.maintenance_reminders(association_id,title,due_on,month_only,every_months) values (%s,'Drains','2027-08-01',true,%s) returning id"; i = w.as_("kate", new, w.a, 12)[0][0]; t = "select title from public.maintenance_reminders"
    assert len(w.as_("olga", t)) == 1 and w.as_("eve", t) == [] and w.as_("tina", t) == [] and w.as_("kate", t, aal="aal1") == []; w.fails(None, t, match="permission denied")
    w.fails("olga", new, w.a, 12, match="row-level"); w.fails("kate", new, w.a, 0, match="check"); w.fails("kate", new, w.b, 12, match="row-level"); assert w.as_("olga", "update public.maintenance_reminders set closed_on='2027-01-01' where id=%s", i) == 0 and w.as_("olga", "delete from public.maintenance_reminders") == 0
    assert w.as_("kate", "update public.maintenance_reminders set closed_on='2027-01-01', closed_reason='New pipes' where id=%s", i) == 1 and w.as_("kate", "delete from public.maintenance_reminders where id=%s", i) == 1

def test_ledger_import_is_all_or_nothing_and_can_be_undone(w):
    line = lambda c, d, k: {"account": acct(w, c), "debit": d, "credit": k}; good = {"on": "2026-01-05", "what": "Water bill", "ref": "77", "lines": [line("6020", 500, 0), line("1000", 0, 500)]}; q = "select public.import_entries(%s,'gl.csv',%s)"
    for n in ("bea", "olga", "eve"): w.fails(n, q, w.a, json.dumps([good]), match="Not allowed")
    w.fails("kate", q, w.a, json.dumps([good]), aal="aal1", match="Not allowed"); w.fails("kate", q, w.a, json.dumps([good, {**good, "lines": [line("6020", 500, 0), line("1000", 0, 400)]}]), match="must be equal")
    w.fails("kate", q, w.a, json.dumps([{**good, "on": "2099-01-01"}]), match="future"); w.fails("kate", q, w.a, "[]", match="between 1"); before = w.root("select count(*) from public.entries")[0][0]
    i = w.as_("kate", q, w.a, json.dumps([good, good]))[0][0]; assert w.root("select count(*) from public.entries")[0][0] == before + 2; assert w.as_("kate", "select count(*) from public.general_ledger(%s) where entry='Water bill'", w.a)[0][0] == 4
    for n in ("bea", "olga", "eve"): w.fails(n, "select public.undo_import(%s)", i, match="Not allowed")
    assert w.as_("olga", "select * from public.imports") == [] and w.as_("eve", "select * from public.imports") == []; w.as_("kate", "select public.undo_import(%s)", i); assert w.root("select count(*) from public.entries where import_id=%s and voided_at is not null", i)[0][0] == 2; w.fails("kate", "select public.undo_import(%s)", i, match="already undone")

def test_bank_lines_are_reviewed_once(w):
    q = "select public.import_bank(%s,%s,'bank.csv',%s)"; cash = acct(w, "1000"); rows = [{"on": "2026-01-05", "what": "DWP", "amount": -500}, {"on": "2026-01-05", "what": "DWP", "amount": -500}, {"on": "2026-01-06", "what": "DEPOSIT", "amount": 700}, {"on": "2026-01-07", "what": "X", "amount": -500}]
    w.root("update public.accounts set is_cash=true where id=%s", cash)
    for n in ("bea", "olga", "eve"): w.fails(n, q, w.a, cash, json.dumps(rows), match="Not allowed")
    w.fails("kate", q, w.a, acct(w, "6020"), json.dumps(rows), match="bank account"); assert w.as_("kate", q, w.a, cash, json.dumps(rows))[0][0] == 4; w.fails("kate", q, w.a, cash, json.dumps(rows), match="already in the portal")
    assert w.as_("kate", q, w.a, cash, json.dumps(rows + [{"on": "2026-01-08", "what": "Y", "amount": 5}]))[0][0] == 1
    assert w.as_("olga", "select * from public.bank_lines") == []; a, b, dep, x, y = [r[0] for r in w.root("select id from public.bank_lines order by posted_on, description, seq")]; go = "select public.post_bank_line(%s,%s,%s,%s)"; match = "select public.match_bank_line(%s,%s,%s,%s)"
    w.fails("bea", go, a, acct(w, "6020"), None, None, match="Not allowed"); w.fails("kate", go, a, cash, None, None, match="different account"); w.fails("kate", go, a, acct(w, "1200"), None, None, match="different account")
    w.as_("kate", go, a, acct(w, "6020"), None, None); w.fails("kate", go, a, acct(w, "6020"), None, None, match="already reviewed"); e = w.root("select entry_id from public.bank_lines where id=%s", a)[0][0]; assert w.root("select debit_cents-credit_cents from public.entry_lines where entry_id=%s and account_id=%s", e, cash)[0][0] == -500
    w.fails("kate", match, b, e, None, None); w.fails("kate", match, dep, e, None, None, match="do not match"); mine = post(w, "kate", "6020", "1000"); w.as_("kate", match, b, mine, None, None)
    u = w.root("select id from public.units where association_id=%s order by label limit 1", w.a)[0][0]; w.fails("kate", go, dep, None, u, json.dumps([{"kind": "regular_assessment", "amount": 600}]), match="do not match"); w.as_("kate", go, dep, None, u, json.dumps([{"kind": "regular_assessment", "amount": 700}]))
    p = w.root("select payment_id from public.bank_lines where id=%s", dep)[0][0]; assert w.root("select amount_cents from public.payments where id=%s", p)[0][0] == 700; i = w.root("select import_id from public.bank_lines where id=%s", a)[0][0]; w.fails("kate", "select public.undo_import(%s)", i, match="already reviewed")
    w.as_("kate", "update public.entries set voided_at=now(), void_reason='x' where id=%s", e); w.as_("kate", "update public.payments set voided_at=now(), void_reason='x' where id=%s", p); assert w.root("select num_nonnulls(entry_id,payment_id,note) from public.bank_lines where id in (%s,%s)", a, dep) == [(0,), (0,)]
    w.as_("kate", match, x, None, None, "Recorded elsewhere"); w.as_("kate", match, x, None, None, None); w.as_("kate", match, b, None, None, None); w.as_("kate", "select public.undo_import(%s)", i); assert w.root("select count(*) from public.bank_lines where import_id=%s", i)[0][0] == 0


def test_vendors_are_for_staff_only(w):
    i = w.as_("kate", "insert into public.vendors(association_id,name,website) values (%s,'DWP','https://ladwp.example') returning id", w.a)[0][0]; assert len(w.as_("bea", "select * from public.vendors")) == 1
    for n in ("olga", "tina", "eve"): assert w.as_(n, "select * from public.vendors") == []
    assert w.as_("kate", "select * from public.vendors", aal="aal1") == []; w.fails("bea", "insert into public.vendors(association_id,name) values (%s,'x')", w.a, match="row-level"); assert w.as_("bea", "delete from public.vendors") == 0; w.fails("kate", "update public.vendors set website='javascript:alert(1)' where id=%s", i, match="website")


def test_a_changed_fact_loses_its_public_record_mark(w):
    u = w.root("select id from public.units where association_id=%s order by label limit 1", w.a)[0][0]; w.root("update public.units set bedrooms=2, source='public', source_note='County' where id=%s", u)
    w.as_("kate", "update public.units set address='New' where id=%s", u); assert w.root("select source from public.units where id=%s", u) == [("public",)]
    w.as_("kate", "update public.units set bedrooms=3 where id=%s", u); assert w.root("select source, source_note from public.units where id=%s", u) == [(None, "")]
    w.root("update public.associations set building_source='public' where id=%s", w.a); w.as_("kate", "update public.associations set year_built=1979 where id=%s", w.a); assert w.root("select building_source from public.associations where id=%s", w.a) == [(None,)]; w.fails("kate", "update public.associations set building_source='public' where id=%s", w.a, match="denied")


def test_unit_owners_choose_who_sees_a_renovation(w):
    u1, u2 = [w.root("select id from public.units where association_id=%s and label=%s", w.a, n)[0][0] for n in ("1", "2")]; d = lambda **k: json.dumps({"title": "Water heater", "cost_cents": 200000, "share": "unit", **k}); save = "select public.save_unit_renovation(%s,%s,%s)"; see = lambda n: w.as_(n, "select title, cost_cents, access from public.unit_renovations(%s)", w.a)
    p = w.as_("olga", save, None, u1, d())[0][0]; assert see("olga") == [("Water heater", 200000, 3)]; assert all(see(n) == [] for n in ("omar", "kate", "bea", "tina", "eve"))
    for n in ("omar", "tina", "eve", "bea"): w.fails(n, save, None, u1, d(), match="Not allowed"); w.fails(n, save, p, u1, d(), match="Not allowed"); w.fails(n, "select public.delete_unit_renovation(%s)", p, match="Not allowed")
    w.fails("kate", save, p, u1, d(share="board"), match="Not allowed"); w.fails("olga", "select * from public.unit_projects", match="permission denied")
    path = f"{w.a}/renovations/{p}/x/r.pdf"; put = "insert into storage.objects(bucket_id,name) values ('documents',%s)"; row = "insert into public.documents(association_id,folder,title,access,unit_id,unit_project_id,storage_path) values (%s,'unit_file','Receipt','unit',%s,%s,%s)"
    for n in ("omar", "kate", "eve"): w.fails(n, put, path, match="row-level"); w.fails(n, row, w.a, u1, p, path, match="row-level")
    w.as_("olga", put, path); w.as_("olga", row, w.a, u1, p, path); files = lambda n: (len(w.as_(n, "select 1 from public.documents where unit_project_id=%s", p)), len(w.as_(n, "select 1 from storage.objects where name=%s", path)))
    assert files("olga") == (1, 1) and all(files(n) == (0, 0) for n in ("omar", "kate", "bea", "tina", "eve")); w.fails("olga", put, f"{w.a}/free/r.pdf", match="row-level")
    w.as_("olga", save, p, u1, d(share="owners")); assert see("omar") == [("Water heater", None, 1)] and see("kate") == [("Water heater", None, 1)] and see("tina") == [] and files("omar") == (0, 0)
    w.as_("olga", save, p, u1, d(share="board", share_cost=True)); assert see("omar") == [] and see("kate") == [("Water heater", 200000, 2)] and files("kate") == (1, 1); assert w.as_("kate", "delete from public.documents where unit_project_id=%s", p) == 0
    h = w.as_("kate", save, None, u2, d(lifespan_years=10))[0][0]; assert w.as_("kate", "select 1 from public.unit_renovations(%s) where id=%s", w.a, h) == [] and w.as_("omar", "select lifespan_years, access from public.unit_renovations(%s) where id=%s", w.a, h) == [(10, 3)]; w.fails("kate", save, h, u2, d(), match="Not allowed"); q = w.as_("kate", save, None, u2, d(share="board"))[0][0]; assert w.as_("kate", "select access from public.unit_renovations(%s) where id=%s", w.a, q) == [(3,)]; w.as_("omar", save, q, u2, d(share="unit")); assert w.as_("kate", "select 1 from public.unit_renovations(%s) where id=%s", w.a, q) == []
    w.as_("olga", "select public.delete_unit_renovation(%s)", p); assert w.root("select count(*) from public.documents where unit_project_id=%s", p)[0][0] == 0


def test_request_files_open_for_the_unit_and_staff_only(w):
    u = w.root("select id from public.units where association_id=%s and label='1'", w.a)[0][0]; r = w.as_("olga", "insert into public.maintenance_requests(association_id,unit_id,title) values (%s,%s,'Glass') returning id", w.a, u)[0][0]; put = "insert into storage.objects(bucket_id,name) values ('documents',%s)"; row = "insert into public.documents(association_id,folder,title,access,unit_id,request_id,storage_path) values (%s,'unit_file','Photo','unit',%s,%s,%s)"; path = lambda n: f"{w.a}/requests/{r}/{n}/p.jpg"
    for n in ("omar", "tina", "eve", "bea"): w.fails(n, put, path(n), match="row-level"); w.fails(n, row, w.a, u, r, path(n), match="row-level")
    for n in ("olga", "kate"): w.as_(n, put, path(n)); w.as_(n, row, w.a, u, r, path(n))
    see = lambda n: len(w.as_(n, "select 1 from public.documents where request_id=%s", r)); assert [see(n) for n in ("olga", "kate", "bea", "omar", "tina", "eve")] == [2, 2, 2, 0, 0, 0]; assert len(w.as_("omar", "select 1 from storage.objects where name like %s", f"{w.a}/requests/%")) == 0
    gone = lambda n, x: (w.as_(n, "delete from storage.objects where name=%s", path(x)), w.as_(n, "delete from public.documents where storage_path=%s", path(x))); assert gone("olga", "kate") == (0, 0) and gone("bea", "olga") == (0, 0); assert gone("olga", "olga") == (1, 1) and gone("kate", "kate") == (1, 1)


def test_email_inbox_takes_only_what_the_key_allows(w):
    u = w.root("select id from public.units where association_id=%s and label='1'", w.a)[0][0]; w.root("update public.people set email='olga@example.test' where user_id=%s", w.users["olga"]); w.root("update public.people set email='tina@example.test' where user_id=%s", w.users["tina"])
    for n in ("bea", "olga", "eve"): w.fails(n, "select public.create_inbox_key(%s)", w.a, match="Not allowed")
    k = w.as_("kate", "select public.create_inbox_key(%s)", w.a)[0][0]; assert len(k) == 64 and not any(k in str(x) for x in w.root("select * from app.inbox_keys")); w.fails("kate", "select * from app.inbox_keys", match="permission denied")
    get = lambda n, key=k, **x: w.as_(None, "select public.receive_email(%s,%s)", key, json.dumps({"category": "request", "message_id": n, "received_at": "2026-12-31T10:00:00Z", "from": "Olga@Example.test", "subject": "Water leak", "body": "Under the sink", "verified": True, "files": 1, **x}))[0][0]
    w.c.execute("savepoint k"); import psycopg as pg
    with pytest.raises(pg.Error, match="Not allowed"): get("x", key="wrong")
    w.c.execute("rollback to savepoint k"); r = get("m1"); assert r["urgent"] and r["known"] and r["unit"] == "1" and "kate@example.test" in r["board"] and r["owners"] == []; assert get("m1") == {"duplicate": True}
    q = w.root("select q.title, q.urgent, q.unit_id, q.submitted_by::text from public.maintenance_requests q join public.inbox_items i on i.request_id=q.id where i.id=%s", r["item"])[0]; assert q == ("Water leak", True, u, w.users["olga"])
    put = "insert into storage.objects(bucket_id,name) values ('documents',%s)"; path = f"{w.a}/inbox/{r['item']}/z/p.jpg"; w.fails(None, put, f"{w.a}/free/p.jpg", match="row-level"); w.as_(None, put, path); w.fails(None, put, path + "2", match="row-level"); w.fails(None, "select public.receive_email_file('wrong',%s,'p.jpg',%s)", r["item"], path, match="Not allowed")
    w.as_(None, "select public.receive_email_file(%s,%s,'p.jpg',%s)", k, r["item"], path); see = lambda n: len(w.as_(n, "select 1 from public.documents where storage_path=%s", path)); assert [see(n) for n in ("olga", "kate", "omar", "tina", "eve")] == [1, 1, 0, 0, 0]; assert w.as_("omar", "select * from public.inbox_items") == [] and w.as_("olga", "select * from public.inbox_items") == []
    t = get("m2", **{"from": "tina@example.test", "body": "Door sticks", "subject": "Door"}); assert not t["urgent"] and t["board"] == [] and t["owners"] == ["olga@example.test"]
    for x in (get("m3", verified=False), get("m4", **{"from": "stranger@else.test"})): assert x["unit"] in (None, "1") and w.root("select status from public.inbox_items where id=%s", x["item"]) == [("new",)]
    w.fails("bea", "select public.inbox_to_request(%s,%s,'x')", x["item"], u, match="Not allowed"); w.as_("kate", "select public.inbox_to_request(%s,%s,'x')", x["item"], u); w.fails("kate", "select public.inbox_to_request(%s,%s,'x')", x["item"], u, match="already filed"); w.fails(None, "select * from public.inbox_items", match="permission denied")

def test_one_address_takes_mail_only_from_known_senders(w):
    w.root("update public.people set email='olga@example.test' where user_id=%s", w.users["olga"]); w.root("update public.people set email='kate@example.test', user_id=%s where user_id=%s", w.users["kate"], w.users["tina"]); w.root("insert into public.vendors(association_id,name,email) values (%s,'Pipes Inc','Pipes@Example.test')", w.a); w.root("update public.associations set inbox_email='hoa@example.test' where id=%s", w.a)
    k = w.as_("kate", "select public.create_inbox_key(%s)", w.a)[0][0]; w.fails(None, "select public.takes_email_from('wrong','olga@example.test')", match="Not allowed"); w.fails("kate", "select public.takes_email_from(%s,'x')", k, match="permission denied"); assert [w.as_(None, "select public.takes_email_from(%s,%s)", k, n)[0][0] for n in ("Olga@example.test", "pipes@example.test", "hoa@example.test", "no-reply@google.test", "")] == [True, True, True, False, False]; assert w.root("select inbox_one from public.associations where id=%s", w.a) == [(True,)]
    get = lambda n, sender, subject, body="": w.as_(None, "select public.receive_email(%s,%s)", k, json.dumps({"category": "auto", "message_id": n, "received_at": "2026-12-31T10:00:00Z", "from": sender, "subject": subject, "body": body, "verified": True, "files": 30}))[0][0]
    assert get("g", "no-reply@google.test", "Code 1234") == {"ignored": True} and w.root("select count(*) from public.inbox_items where message_id='g'") == [(0,)]
    see = lambda r: (r["category"], r["filed"], r["urgent"]); assert see(get("1", "olga@example.test", "Kitchen leak")) == ("request", True, True) and see(get("2", "olga@example.test", "Re: Emergency contact list", "No leak and no flooding here")) == ("document", False, False) and see(get("3", "olga@example.test", "Hello", "The gate is broken")) == ("request", False, False)
    assert see(get("4", "pipes@example.test", "Invoice 12 for leak repair")) == ("receipt", False, False) and see(get("5", "hoa@example.test", "Fwd: garage pictures")) == ("document", False, False) and see(get("6", "kate@example.test", "Pipe leak pictures")) == ("request", False, False); assert w.root("select file_count from public.inbox_items where message_id='5'") == [(30,)]
    old = lambda n, subject, files=0, sender="hoa@example.test": w.as_(None, "select public.receive_email(%s,%s)", k, json.dumps({"category": "auto", "message_id": n, "received_at": "2026-12-31T10:00:00Z", "from": sender, "subject": subject, "body": "123456", "verified": True, "files": files}))[0][0]
    assert all(r == {"ignored": True} for r in (old("7", "Your HOA portal code"), old("8", "Confirm your email address"), old("9", "Fwd: Your HOA portal code"), old("10", "Reminder"), old("11", "Away for now Re: Washer", sender="olga@example.test"))); assert old("12", "Fwd: Roof quote")["item"] and old("13", "Garage", 3)["item"]

def test_claims_are_private_to_people_with_the_claims_permission(w):
    c = w.as_("kate", "insert into public.claims(association_id,title,cause,lost_on,insurer) values (%s,'Garage flood','water','2026-01-05','Acme') returning id", w.a)[0][0]; w.as_("kate", "insert into public.claim_items(association_id,claim_id,name,claimed_cents) values (%s,%s,'Gate motor',120000)", w.a, c); w.as_("kate", "insert into public.claim_payments(association_id,claim_id,paid_on,amount_cents,is_final) values (%s,%s,'2026-03-01',50000,true)", w.a, c); w.as_("kate", "insert into public.claim_notes(association_id,claim_id,on_date,note) values (%s,%s,'2026-01-06','Called')", w.a, c)
    w.fails("kate", "insert into public.claim_payments(association_id,claim_id,paid_on,amount_cents,is_final) values (%s,%s,'2026-04-01',1,true)", w.a, c, match="one_final_payment")
    path = f"{w.a}/claims/{c}/{uuid.uuid4()}-photo.jpg"; doc = "insert into public.documents(association_id,title,folder,storage_path,document_date,access,claim_id) values (%s,'Photo','insurance',%s,'2026-01-05',%s,%s)"
    w.as_("kate", "insert into storage.objects(bucket_id,name) values ('documents',%s)", path); w.fails("kate", doc, w.a, path, "members", c, match="private_files_are_kept_apart"); w.fails("kate", doc, w.a, path, "board", None, match="private_files_are_kept_apart"); w.as_("kate", doc, w.a, path, "board", c)
    tables = ("claims", "claim_items", "claim_payments", "claim_notes"); sees = lambda n, **k: [len(w.as_(n, f"select * from public.{t}", **k)) for t in tables] + [len(w.as_(n, "select id from public.documents where claim_id is not null", **k)), len(w.as_(n, "select name from storage.objects where name=%s", path, **k))]
    assert sees("kate") == sees("bea") == [1] * 6; assert sees("kate", aal="aal1") == sees("olga") == sees("tina") == sees("eve") == [0] * 6
    w.fails("bea", "insert into public.claims(association_id,title,lost_on) values (%s,'x','2026-01-01')", w.a, match="row-level security"); w.fails("bea", doc, w.a, path + "2", "board", c, match="row-level security"); assert w.as_("bea", "delete from public.claim_items") == 0
    # Seeing documents is not enough to open a claim's files, and editing documents is not enough to change them.
    w.root("update public.role_permissions set level=0 where association_id=%s and role='board' and module='claims'", w.a); w.root("update public.role_permissions set level=2 where association_id=%s and role='board' and module='documents'", w.a)
    assert sees("bea") == [0] * 6; w.fails("bea", doc, w.a, path + "3", "board", c, match="row-level security"); w.fails("bea", "insert into storage.objects(bucket_id,name) values ('documents',%s)", path + "4", match="row-level security"); assert w.as_("bea", "delete from public.documents where claim_id is not null") == 0
    w.fails("eve", "insert into public.claim_items(association_id,claim_id,name) values (%s,%s,'x')", w.b, c, match="foreign key"); w.fails(None, "select * from public.claims", match="permission denied")
def test_a_claim_with_files_or_a_day_old_cannot_be_deleted(w):
    new = lambda: w.as_("kate", "insert into public.claims(association_id,title,lost_on) values (%s,'x','2026-01-05') returning id", w.a)[0][0]; c = new()
    w.fails("kate", "update public.claims set reported_on='2026-01-01' where id=%s", c, match="check"); w.as_("kate", "insert into public.documents(association_id,title,folder,storage_path,access,claim_id) values (%s,'P','insurance',%s,'board',%s)", w.a, f"{w.a}/claims/{c}/p.pdf", c); assert w.as_("kate", "delete from public.claims where id=%s", c) == 0
    d = new(); assert w.as_("kate", "delete from public.claims where id=%s", d) == 1; e = new(); w.root("update public.claims set created_at=now()-interval '2 days' where id=%s", e); assert w.as_("kate", "delete from public.claims where id=%s", e) == 0


def test_utility_bills_stay_with_the_unit_and_staff_see_only_shared_ones(w):
    u1, u2 = w.u["1"], w.u["2"]; add = "insert into public.unit_records(association_id,unit_id,kind,starts_on,ends_on,usage,share,by_staff) values (%s,%s,'electric','2026-01-01','2026-01-31',400,%s,%s) returning id"; see = lambda n, r: len(w.as_(n, "select 1 from public.unit_records where id=%s", r)); everyone = ("olga", "omar", "kate", "bea", "tina", "eve")
    mine, shared = [w.as_("olga", add, w.a, u1, s, False)[0][0] for s in ("unit", "board")]; assert [see(n, mine) for n in everyone] == [1, 0, 0, 0, 0, 0] and [see(n, shared) for n in everyone] == [1, 0, 1, 1, 0, 0]
    for n in ("omar", "tina", "eve", "kate", "bea"): w.fails(n, add, w.a, u1, "board", False, match="row-level")
    for n in ("olga", "bea", "eve"): w.fails(n, add, w.a, u1, "board", True, match="row-level"); w.fails(n, add, w.a, None, "board", True, match="row-level")
    w.fails("kate", add, w.a, u1, "board", True, aal="aal1", match="row-level"); w.fails("kate", add, w.a, u1, "unit", True, match="check"); w.fails("olga", add, w.a, None, "unit", False, match="row-level")
    hoa, staff = w.as_("kate", add, w.a, None, "board", True)[0][0], w.as_("kate", add, w.a, u1, "board", True)[0][0]; assert [see(n, hoa) for n in everyone] == [0, 0, 1, 1, 0, 0] and [see(n, staff) for n in everyone] == [1, 0, 1, 1, 0, 0]
    change = "update public.unit_records set note='x' where id=%s"; drop = "delete from public.unit_records where id=%s"
    assert [w.as_(n, change, shared) for n in everyone] == [1, 0, 0, 0, 0, 0] and [w.as_(n, change, staff) for n in everyone] == [0, 0, 1, 0, 0, 0] and all(w.as_(n, drop, shared) == 0 for n in everyone[1:]); w.fails("olga", "update public.unit_records set unit_id=%s where id=%s", u2, shared, match="permission denied"); w.fails("olga", "update public.unit_records set by_staff=true where id=%s", shared, match="permission denied")
    path = lambda r: f"{w.a}/unit-records/{r}/x/bill.pdf"; put = "insert into storage.objects(bucket_id,name) values ('documents',%s)"; row = "insert into public.documents(association_id,folder,title,access,unit_record_id,storage_path) values (%s,'unit_file','bill','board',%s,%s)"
    for r in (mine, shared):
        for n in everyone[1:]: w.fails(n, put, path(r), match="row-level"); w.fails(n, row, w.a, r, path(r), match="row-level")
        w.as_("olga", put, path(r)); w.as_("olga", row, w.a, r, path(r))
    files = lambda n, r: (len(w.as_(n, "select 1 from public.documents where unit_record_id=%s", r)), len(w.as_(n, "select 1 from storage.objects where name=%s", path(r))))
    assert [files(n, mine)[0] + files(n, mine)[1] for n in everyone] == [2, 0, 0, 0, 0, 0] and [files(n, shared) for n in everyone] == [(1, 1), (0, 0), (1, 1), (1, 1), (0, 0), (0, 0)]
    w.fails("kate", "insert into public.documents(association_id,folder,title,storage_path) values (%s,'other','x',%s)", w.a, path(mine), match="kept_apart"); w.fails("olga", row, w.a, mine, f"{w.a}/other/x.pdf", match="kept_apart"); assert w.as_("kate", "delete from public.documents where unit_record_id=%s", shared) == 0 and w.as_("kate", "delete from storage.objects where name=%s", path(shared)) == 0
    # After a sale the new owner starts with an empty list, and the seller no longer has access.
    w.root("update public.unit_records set created_at='2025-06-01' where id in (%s,%s)", mine, shared); w.root("update public.unit_people set ends_on='2026-01-01' where unit_id=%s and person_id=%s", u1, w.p["olga"]); w.root("insert into public.unit_people(association_id,unit_id,person_id,relation,starts_on) values (%s,%s,%s,'owner','2026-01-01')", w.a, u1, w.p["omar"])
    assert [see(n, shared) for n in ("olga", "omar", "kate")] == [0, 0, 1] and files("omar", mine) == (0, 0); w.fails("omar", put, path(shared), match="row-level")

def test_residents_see_only_what_neighbors_agreed_to_share(w):
    see = lambda n, **k: w.as_(n, "select full_name, phone, email, emergency_name from public.resident_emergency_list(%s)", w.a, **k); o, t = w.p["olga"], w.p["tina"]; w.root("update public.people set phone='8185550142', emergency_name='Ann (sister)' where id in (%s,%s)", o, t); share = "select public.share_on_emergency_list(%s,%s,%s,%s)"
    assert see("kate") == [] and see("omar") == []; w.as_("olga", share, o, True, False, False); assert all(see(n) == [("olga", "8185550142", None, None)] for n in ("olga", "omar", "tina", "kate", "bea")) and see("eve") == []; w.fails(None, "select * from public.resident_emergency_list(%s)", w.a, match="permission denied")
    for n in ("omar", "bea", "eve", "tina"): w.fails(n, share, o, True, True, True, match="Not allowed")
    w.as_("kate", share, t, False, True, True); assert ("tina", None, "tina@example.test", "Ann (sister)") in see("omar"); w.as_("olga", share, o, False, False, False); assert [x[0] for x in see("omar")] == ["tina"]; w.root("update public.unit_people set ends_on='2026-01-01' where person_id=%s", t); assert see("omar") == []
