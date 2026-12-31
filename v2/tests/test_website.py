import os, pathlib, subprocess, sys, time, urllib.request
import psycopg, pytest
from playwright.sync_api import sync_playwright, expect
pytestmark = pytest.mark.skipif("POSTGREST" not in os.environ, reason="needs a PostgREST binary")
HERE = pathlib.Path(__file__).parent; DSN = os.environ["TEST_DSN"]; URL = "http://127.0.0.1:8130/"; SHOTS = os.environ.get("SHOTS")

@pytest.fixture(scope="module")
def stack():
    with psycopg.connect(DSN, autocommit=True) as c:
        c.execute("drop schema if exists public, app, auth, storage cascade; create schema public")
        c.execute((HERE / "stub_supabase.sql").read_text()); [c.execute(f.read_text()) for f in sorted((HERE.parent / "migrations").glob("*.sql"))]
        c.execute("insert into public.associations(name) values ('Sample five-unit HOA')")
        c.execute("insert into public.role_permissions select a.id, r::public.member_role, m, case when r='manager' then 2 when m='settings' then 0 else 1 end from public.associations a, unnest(array['manager','board']) r, unnest(enum_range(null::public.app_module)) m")
        c.execute("insert into public.invitations(association_id,email,role) select id,'manager@example.test','manager' from public.associations")
    env = {**os.environ, "JWT_SECRET": "x" * 40, "REST_URL": "http://127.0.0.1:8131", "PORT": "8130", "PGRST_DB_URI": f"postgresql://postgres@127.0.0.1:5544/postgres", "PGRST_DB_SCHEMAS": "public", "PGRST_DB_ANON_ROLE": "anon", "PGRST_JWT_SECRET": "x" * 40, "PGRST_SERVER_PORT": "8131", "PGRST_LOG_LEVEL": "crit"}
    ps = [subprocess.Popen([os.environ["POSTGREST"]], env=env), subprocess.Popen([sys.executable, HERE / "local_stack.py"], env=env)]
    for _ in range(50):
        try: urllib.request.urlopen(URL); urllib.request.urlopen("http://127.0.0.1:8131/"); break
        except Exception: time.sleep(.2)
    yield; [p.kill() for p in ps]

class Site:
    def __init__(self, b, width=1280): self.p = b.new_context(viewport={"width": width, "height": 900}).new_page(); self.errors = []; self.p.on("pageerror", lambda e: self.errors.append(str(e))); self.p.route("**/fonts.g*/**", lambda r: r.abort())
    def sign_in(self, email, staff=False):
        p = self.p; p.goto(URL); p.fill("#em", email); p.click("#gb"); p.fill("#cd", "123456"); p.click("text=Sign in")
        if staff: p.wait_for_selector("#mc"); p.fill("#mc", "123456"); p.click("text=Continue")
        return self
    def go(self, h): self.p.evaluate(f"location.hash='{h}'"); return self.p
    def fill(self, button, **x):
        self.p.click(f"main button:text-is('{button}')")
        for k, v in x.items():
            e = self.p.locator(f"#x-{k}"); t = e.evaluate("e=>e.type||e.tagName")
            if t == "file": e.set_input_files(v)
            elif t == "checkbox": e.set_checked(v)
            elif t.startswith("select"): e.select_option(label=v)
            else: e.fill(v)
        self.p.click("#ds")
    def do(self, button, **x): self.fill(button, **x); expect(self.p.locator("#dlg")).to_be_hidden()
    def shot(self, n):
        if SHOTS: self.p.wait_for_timeout(100); self.p.screenshot(path=f"{SHOTS}/{n}.png")

def test_manager_sets_up_and_each_owner_sees_only_their_own(stack, tmp_path):
    f = tmp_path / "u.csv"; f.write_text('Unit,Address,Owner,Email\n1,"1 Main St, #1",Ann <b>Lee</b>,ann@example.test\n2,,Bo Cruz,bo@example.test\n'); pdf = tmp_path / "rules.pdf"; pdf.write_bytes(b"%PDF-1.4 test")
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=["--no-sandbox"]); m = Site(b).sign_in("manager@example.test", True); p = m.p
        expect(p.locator("#pt")).to_have_text("Dashboard"); m.shot("dash0")
        m.go("units"); m.do("Import CSV", f=str(f)); expect(p.locator(".card")).to_have_count(2); expect(p.locator(".card").first).to_contain_text("Ann <b>Lee</b>")
        m.fill("Import CSV", f=str(f)); expect(p.locator("#de")).to_contain_text("Already in the portal: unit 1, 2"); p.click("#dc")
        m.go("invoices"); first = p.evaluate("(()=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-1);return Logic.iso(d)})()")
        m.do("Add recurring dues", unit_id="Every unit", amount_cents="$400.00", first_due_on=first); p.click("text=Issue dues through this month"); expect(p.locator("#msg")).to_have_text("4 invoices were issued."); p.click("text=Issue dues through this month"); expect(p.locator("#msg")).to_have_text("Everything is already issued.")
        m.fill("Add invoice", description="x", amount_cents="4o0"); expect(p.locator("#de")).to_contain_text("needs an amount"); p.click("#dc")
        m.go("payments"); m.do("Record payment", unit_id="Unit 1", amount_cents="800", reference="Check 101"); m.do("Record payment", unit_id="Unit 2", amount_cents="100")
        m.fill("Record payment", unit_id="Unit 2", amount_cents="1", reference="1234 5678 9012"); expect(p.locator("#de")).to_contain_text("Do not enter bank"); p.click("#dc"); m.shot("payments")
        m.go("documents"); m.do("Upload document", title="House rules", folder="Rules", access="All owners and tenants", f=str(pdf)); m.do("Upload document", title="Statement of Information", folder="State filings", access="Board and manager only", f=str(pdf)); m.do("Upload document", title="Draft contract", folder="Contracts", access="Board and manager only", f=str(pdf))
        m.fill("Upload document", title="S", folder="Executive session", access="All owners and tenants", f=str(pdf)); expect(p.locator("#de")).to_contain_text("board and manager only"); p.click("#dc")
        with p.expect_popup() as pop: p.locator(".item", has_text="House rules").locator("text=Open").click()
        pop.value.close(); m.go("units"); expect(p.locator(".card").nth(0)).to_contain_text("$0.00"); expect(p.locator(".card").nth(1)).to_contain_text("$700.00"); m.shot("units"); m.go("dashboard"); m.shot("dash")
        m.go("people")
        for n, r in (("Ann", "Owner"), ("Bo", "Owner"), ("Bo", "Board member")):
            p.locator(".item", has_text=n).locator("[data-a=invite]").click(); p.select_option("#x-role", label=r); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden()
        m.shot("people"); m.go("settings"); m.shot("settings"); m.go("start"); m.shot("start")
        a = Site(b, 390).sign_in("ann@example.test"); q = a.p; expect(q.locator("#pt")).to_have_text("My account"); expect(q.locator(".fig")).to_have_text("$0.00"); assert "Unit 2" not in q.inner_text("body"); a.shot("owner")
        a.go("documents"); expect(q.locator("main .item")).to_have_count(1); expect(q.locator("main")).to_contain_text("House rules"); expect(q.locator("text=Upload document")).to_have_count(0)
        a.go("contact"); a.do("Edit", phone="555-0100"); expect(q.locator("main")).to_contain_text("555-0100")
        assert q.evaluate("(async()=>{const s=JSON.parse(Object.entries(localStorage).find(([k])=>k.includes('auth'))[1]);const r=await fetch('/rest/v1/payments?select=*',{headers:{Authorization:'Bearer '+s.access_token}});return (await r.json()).length})()") == 1
        o = Site(b).sign_in("bo@example.test"); w = o.p; w.wait_for_selector("#mc"); o.shot("mfa"); w.click("#own"); expect(w.locator(".fig")).to_have_text("$700.00")
        w.click("text=Open manager view"); w.fill("#mc", "000000"); w.click("text=Continue"); expect(w.locator("#ge")).to_contain_text("did not work"); w.fill("#mc", "123456"); w.click("text=Continue"); expect(w.locator("#pt")).to_have_text("Dashboard")
        o.go("payments"); expect(w.locator("main tbody tr")).to_have_count(2); expect(w.locator("main button")).to_have_count(0); expect(w.locator("nav >> text=Settings")).to_have_count(0)
        m.go("payments"); p.locator("[data-a=voidPayment]").first.click(); p.fill("#x-r", "Bounced"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("main")).to_contain_text("Void: Bounced")
        m.go("people"); p.locator(".item", has_text="Ann").locator("[data-a=revoke]").click(); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); q.reload(); expect(q.locator("h1")).to_have_text("No access yet")
        z = Site(b).sign_in("stranger@example.test"); expect(z.p.locator("h1")).to_have_text("No access yet")
        for s in (m, a, o, z):
            assert s.errors == [] and not s.p.evaluate("document.documentElement.scrollWidth>innerWidth")
        b.close()
