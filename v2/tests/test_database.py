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
            if unit: w.as_("kate", "insert into public.unit_people(association_id,unit_id,person_id,relation) values (%s,%s,%s,%s)", w.a, w.u[unit], w.p[n], rel)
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
    q = "select public.update_my_contact(%s,'new@example.test','555-0100','PO Box 1','email',false)"; w.as_("olga", q, w.p["olga"], aal="aal1"); w.fails("olga", q, w.p["omar"], match="Not allowed")
def test_company_manager_sees_all_its_associations(w):
    w.user("mia"); c = w.root("insert into public.companies(name) values ('Co') returning id")[0][0]; w.root("insert into public.company_managers values (%s,%s)", c, w.users["mia"]); w.root("update public.associations set company_id=%s where id=%s", c, w.a)
    assert w.as_("mia", "select name from public.associations") == [("Test HOA",)] and w.as_("mia", "select label from public.units order by 1") == [("1",), ("2",)]
def test_every_table_is_protected(w): assert w.root("select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity") == []
def test_files_follow_the_document_rules(w):
    put = "insert into storage.objects(bucket_id,name) values ('documents',%s)"; ls = lambda n: {r[0].split("/")[1] for r in w.as_(n, "select name from storage.objects")}
    for t, a, u in (("rules", "members", None), ("draft", "board", None), ("two", "unit", w.u["2"])):
        w.as_("kate", put, f"{w.a}/{t}"); w.as_("kate", "insert into public.documents(association_id,folder,title,access,unit_id,storage_path) values (%s,'other',%s,%s,%s,%s)", w.a, t, a, u, f"{w.a}/{t}")
    assert ls("olga") == {"rules"} and ls("omar") == {"rules", "two"} and ls("tina") == {"rules"} and ls("eve") == set() and ls(None) == set()
    for n in ("olga", "bea", "eve"): w.fails(n, put, f"{w.a}/x", match="row-level security")
    w.fails("kate", put, f"{w.b}/x", match="row-level security"); w.fails("kate", put, "nonsense/x", match="row-level security")
    w.fails("kate", "insert into public.documents(association_id,folder,title,access,storage_path) values (%s,'other','x','members',%s)", w.a, f"{w.b}/x", match="file_belongs")
def test_visitors_cannot_create_associations(w): w.fails("olga", "select public.create_association('Mine')", match="permission denied")
