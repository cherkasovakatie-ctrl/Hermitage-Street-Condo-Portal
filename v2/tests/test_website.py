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
    env = {**os.environ, "JWT_SECRET": "x" * 40, "REST_URL": "http://127.0.0.1:8131", "PORT": "8130", "PGRST_DB_URI": f"postgresql://postgres@127.0.0.1:5544/postgres", "PGRST_DB_SCHEMAS": "public", "PGRST_DB_ANON_ROLE": "anon", "PGRST_JWT_SECRET": "x" * 40, "PGRST_SERVER_PORT": "8131", "PGRST_LOG_LEVEL": "crit", "PGRST_DB_MAX_ROWS": "5"}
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
    def pay(self, unit, amounts, ref="", ok=True):
        p = self.p; p.click("main button:text-is('Record payment')"); p.select_option("#x-unit_id", label=unit)
        for i, a in enumerate(amounts):
            if p.locator(".split").count() <= i: p.click(".more")
            p.locator(".split input").nth(i).fill(a)
        p.fill("#x-ref", ref); p.click("#ds")
        if ok: expect(p.locator("#dlg")).to_be_hidden()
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
        m.do("Add recurring charge", unit_id="Every unit", amount_cents="$400.00", first_due_on=first); p.click("text=Issue charges through this month"); expect(p.locator("#msg")).to_have_text("4 invoices were issued."); p.click("text=Issue charges through this month"); expect(p.locator("#msg")).to_have_text("Everything is already issued.")
        m.fill("Add invoice", description="x", amount_cents="4o0"); expect(p.locator("#de")).to_contain_text("needs an amount"); p.click("#dc")
        m.go("payments"); m.pay("Unit 1", ["800"], ref="Check 101"); m.pay("Unit 2", ["100"])
        m.pay("Unit 2", ["1"], ref="1234 5678 9012", ok=False); expect(p.locator("#de")).to_contain_text("Do not enter bank"); p.click("#dc"); m.shot("payments")
        m.go("documents"); m.do("Upload document", title="House rules", folder="Rules", access="All owners", f=str(pdf)); m.do("Upload document", title="Statement of Information", folder="State filings", access="Board and manager only", f=str(pdf)); m.do("Upload document", title="Draft contract", folder="Contracts", access="Board and manager only", f=str(pdf))
        m.fill("Upload document", title="S", folder="Executive session", access="All owners", f=str(pdf)); expect(p.locator("#de")).to_contain_text("board and manager only"); p.click("#dc")
        with p.expect_popup() as pop: p.locator(".item", has_text="House rules").locator("text=Open").click()
        pop.value.close(); m.go("transactions"); p.click("text=Add entry"); p.fill("#x-what", "City Water bill"); p.fill("#x-ref", "77"); p.set_input_files("#x-f", str(pdf)); p.select_option("#x-access", label="All owners"); p.locator(".split select").first.select_option(label="6020 Water and power"); p.locator(".split input").first.fill("250"); p.click(".more"); p.locator(".split select").nth(1).select_option(label="6050 Trash services"); p.locator(".split input").nth(1).fill("60"); expect(p.locator(".total")).to_have_text("Total $310.00"); m.shot("split-entry"); p.click("#ds"); expect(p.locator("#de")).to_contain_text("Cover the bank"); p.check("#x-numbers_covered"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); g = p.locator("#gl tbody tr"); expect(g).to_have_count(15); expect(p.locator("#gl")).to_contain_text("Total debits $2,810.00 · Total credits $2,810.00")
        p.fill("#g-q", "water"); expect(g).to_have_count(3); expect(g.first).to_contain_text("rules.pdf"); p.click("text=Clear filters"); p.fill("#g-min", "800"); expect(g).to_have_count(2); p.locator("[data-a=attach]").first.click(); p.set_input_files("#x-f", str(pdf)); p.fill("#x-title", "Deposit slip"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("#gl")).to_contain_text("Deposit slip")
        p.click("text=Clear filters"); p.select_option("#g-sort", label="Amount"); expect(g.first).to_contain_text("$800.00"); p.click("[data-a=flip]"); expect(g.first).to_contain_text("$60.00"); p.select_option("#g-sort", label="Account"); expect(g.first).to_contain_text("1000 Operating cash"); m.shot("ledger")
        m.go("units"); expect(p.locator(".card").nth(0)).to_contain_text("$0.00"); expect(p.locator(".card").nth(1)).to_contain_text("$700.00"); m.shot("units"); m.go("dashboard"); m.shot("dash")
        m.go("people")
        for n, r in (("Ann", "Owner"), ("Bo", "Owner"), ("Bo", "Board member")):
            p.locator(".item", has_text=n).locator("[data-a=invite]").click(); p.select_option("#x-role", label=r); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden()
        m.shot("people"); m.go("settings"); m.shot("settings"); m.go("start"); m.shot("start")
        a = Site(b, 390).sign_in("ann@example.test"); q = a.p; expect(q.locator("#pt")).to_have_text("My account"); expect(q.locator(".fig")).to_have_text("$0.00"); assert "Unit 2" not in q.inner_text("body"); a.shot("owner")
        a.go("transactions"); expect(q.locator("#gl")).to_contain_text("Payments received from owners"); expect(q.locator("#gl")).not_to_contain_text("Deposit slip"); assert "Unit " not in q.inner_text("#gl"); expect(q.locator("[data-a=attach]")).to_have_count(0); a.shot("owner-ledger"); a.go("documents"); expect(q.locator("main .item")).to_have_count(2); expect(q.locator("main")).to_contain_text("House rules"); expect(q.locator("text=Upload document")).to_have_count(0)
        a.go("contact"); a.do("Edit", phone="8186410100"); expect(q.locator("main")).to_contain_text("(818) 641-0100")
        assert q.evaluate("(async()=>{const s=JSON.parse(Object.entries(localStorage).find(([k])=>k.includes('auth'))[1]);const r=await fetch('/rest/v1/payments?select=*',{headers:{Authorization:'Bearer '+s.access_token}});return (await r.json()).length})()") == 1
        o = Site(b).sign_in("bo@example.test"); w = o.p; w.wait_for_selector("#mc"); o.shot("mfa"); w.click("#own"); expect(w.locator(".fig")).to_have_text("$700.00")
        w.click("text=Open manager view"); w.fill("#mc", "000000"); w.click("text=Continue"); expect(w.locator("#ge")).to_contain_text("did not work"); w.fill("#mc", "123456"); w.click("text=Continue"); expect(w.locator("#pt")).to_have_text("Dashboard")
        o.go("payments"); expect(w.locator("main tbody tr")).to_have_count(2); expect(w.locator("main button")).to_have_count(0); expect(w.locator("nav >> text=Settings")).to_have_count(0)
        m.go("payments"); p.locator("[data-a=voidPayment]").first.click(); p.fill("#x-r", "Bounced"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("main")).to_contain_text("Void: Bounced")
        m.go("people"); p.locator(".item", has_text="Ann").locator("[data-a=revoke]").click(); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); q.reload(); expect(q.locator("h1")).to_have_text("No access yet")
        z = Site(b).sign_in("stranger@example.test"); expect(z.p.locator("h1")).to_have_text("No access yet")
        for s in (m, a, o, z):
            assert s.errors == [] and not s.p.evaluate("document.documentElement.scrollWidth>innerWidth")
        m.go("units"); m.do("Add unit", label="101"); m.go("invoices"); m.do("Add recurring charge", unit_id="Unit 101", kind="Regular dues", amount_cents="500", first_due_on=first); m.do("Add recurring charge", unit_id="Unit 101", kind="EV charging", amount_cents="75", first_due_on=first); p.click("text=Issue charges through this month"); expect(p.locator("#msg")).to_have_text("4 invoices were issued.")
        m.go("payments"); p.click("main button:text-is('Record payment')"); p.select_option("#x-unit_id", label="Unit 101"); expect(p.locator(".total")).to_have_text("Total $575.00"); expect(p.locator(".split input").nth(1)).to_have_value("75.00"); m.shot("split-pay"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("main")).to_contain_text("Regular dues $500.00"); expect(p.locator("main")).to_contain_text("EV charging $75.00"); assert m.errors == []
        # statements, budget, records
        m.go("transactions"); p.click("main button:text-is('Add entry')"); p.fill("#x-what", "Gardener bill"); p.select_option("#x-side", label="Bill received, not paid yet"); p.locator(".split select").first.select_option(label="6010 Landscape and gardening"); p.locator(".split input").first.fill("90"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("#gl")).to_contain_text("2000 Accounts payable")
        m.go("reports"); t = p.locator("#report"); expect(t).to_contain_text("Modified accrual basis"); expect(t).not_to_contain_text("does not balance"); row = lambda n: [c.strip() for c in t.locator("tr", has_text=n).first.locator("td").all_inner_texts()]
        assert row("Accounts payable")[-1] == "$90.00"; assert row("Total assets")[1:] == row("Total liabilities and fund balances")[1:]; m.shot("balance"); p.select_option("#r-name", label="Budget comparison"); expect(t).to_contain_text("budget has been entered"); p.click("text=Edit budget"); p.get_by_label("6020 Water and power", exact=True).fill("1200"); p.get_by_label("Transfer to reserves", exact=True).fill("600"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); assert row("Water")[1] == "$1,200.00" and row("Transfer to reserves")[1] == "$600.00"
        p.click("text=Edit budget"); p.get_by_label("Transfer to reserves", exact=True).fill(""); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(t).not_to_contain_text("Transfer to reserves"); m.shot("budget"); p.select_option("#r-name", label="Income statement"); m.shot("income"); p.select_option("#r-name", label="Check register"); expect(t).to_contain_text("Opening balance"); m.shot("register")
        with p.expect_download() as dl: p.click("text=Export CSV")
        assert "Check register" in open(dl.value.path(), encoding="utf-8-sig").read()
        m.go("transactions"); a7 = lambda n: p.locator("main section tr", has_text=n).last; a7("7040 Windows").locator("[data-a=delAccount]").click(); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); a7("6020 Water").locator("[data-a=delAccount]").click(); p.click("#ds"); expect(p.locator("#de")).to_contain_text("must stay"); p.click("#dc"); a7("6043 Plumbing").locator("[data-a=editAccount]").click(); p.fill("#x-name", "Plumber"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden()
        m.go("people"); row = lambda n: p.locator("main .item", has_text=n).first; p.click("main button:text-is('Add person')"); p.fill("#x-full_name", "Wrong Unit"); p.select_option("#x-unit_id", index=1); p.locator("#x-phone").press_sequentially("818641"); assert p.locator("#x-phone").input_value() == "(818) 641"; p.click("#ds"); expect(p.locator("#de")).to_contain_text("all 10 digits"); p.locator("#x-phone").press_sequentially("0142"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(row("Wrong Unit")).to_contain_text("(818) 641-0142"); first = row("Wrong Unit").locator("small").inner_text().split(" · ")[0]
        row("Wrong Unit").locator("[data-a=editPerson]").click(); m.shot("edit-person"); assert p.locator("#x-phone").input_value() == "(818) 641-0142"; p.select_option("#x-unit_id", index=2); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); assert row("Wrong Unit").locator("small").inner_text().split(" · ")[0] not in (first, "(818) 641-0142"); row("Wrong Unit").locator("[data-a=editPerson]").click(); p.select_option("#x-unit_id", index=0); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(row("Wrong Unit").locator("small")).to_have_text("(818) 641-0142")
        m.go("units"); expect(p.locator(".pill")).to_have_count(0); p.locator(".card a").first.click(); p.click("text=Edit unit"); p.fill("#x-rental_open_on", "2025-03-01"); p.click("#ds"); expect(p.locator("#de")).to_contain_text("Tick the rental box"); p.check("#x-rented"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("main")).to_contain_text("open for rental since Mar 1, 2025")
        p.click("text=Link a person"); p.select_option("#x-person_id", label="Wrong Unit"); p.fill("#x-starts_on", "2020-01-01"); p.fill("#x-ends_on", "2019-01-01"); p.click("#ds"); expect(p.locator("#de")).to_contain_text("cannot be before"); p.fill("#x-ends_on", "2024-06-30"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); past = p.locator("main .item", has_text="Wrong Unit"); expect(past).to_contain_text("moved in Jan 1, 2020 · moved out Jun 30, 2024"); past.locator("[data-a=editLink]").click(); p.fill("#x-ends_on", "2024-07-31"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(past).to_contain_text("Jul 31, 2024"); m.shot("unit-dates")
        m.go("units"); expect(p.locator(".card .pill")).to_have_text(["Rented"]); expect(p.locator(".cards")).not_to_contain_text("Wrong Unit"); m.shot("rented")
        m.go("settings"); m.do("Edit settings", dashboard_from_year="2014"); m.go("dashboard"); mon = p.locator(".mon"); yr = int(p.evaluate("Logic.iso(new Date()).slice(0,4)")); cols = (yr + 2 - 2014) * 13; expect(mon.locator("thead th")).to_have_count(cols + 1)
        expect(mon).to_contain_text("Plumber"); expect(mon).not_to_contain_text("Windows"); vals = lambda n, s=p: s.locator(f".mon tr:has(th:text-is('{n}'))").first.locator(f"td.yr").nth(yr - 2014).inner_text(); assert vals("Unit 101") == "$500.00" and vals("Total operating expenses") == "$310.00"
        expect(p.locator(".month")).to_contain_text(f"No {yr + 1} budget"); p.click(f"text=Edit {yr + 1} budget"); p.get_by_label("4000 Assessment income", exact=True).fill("12000"); p.get_by_label("6020 Water and power", exact=True).fill("1200"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); nxt = lambda n: mon.locator(f"tr:has(th:text-is('{n}'))").first.locator("td"); expect(nxt("Net income or loss").last).to_have_text("$10,800.00"); expect(nxt("Water and power").nth(cols - 2)).to_have_text("$100.00"); expect(mon.locator("thead th").last).to_contain_text("Budget"); expect(p.locator(".month")).to_contain_text("Cash basis"); expect(p.locator(".month")).to_contain_text("Matches the general ledger"); expect(nxt("Landscape and gardening").nth(cols - 14)).to_have_text("–")
        p.click(f"text=Edit {yr + 1} budget"); p.get_by_label("6000 Insurance", exact=True).fill("3600"); p.get_by_label("6000 Insurance, when").select_option(label="Chosen months"); p.click("#ds"); expect(p.locator("#de")).to_contain_text("at least one month"); g6 = p.get_by_role("group", name="6000 Insurance, months"); g6.get_by_label("Jul").check(); g6.get_by_label("Dec").check(); m.shot("budget-form"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); ins = nxt("Insurance"); assert [ins.nth(cols - 13 + k).inner_text() for k in (5, 6, 11, 12)] == ["–", "$1,800.00", "$1,800.00", "$3,600.00"]; p.click(f"text=Edit {yr + 1} budget"); p.get_by_label("6000 Insurance", exact=True).fill(""); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden()
        assert p.evaluate("(()=>{const w=document.querySelector('#d-wrap').getBoundingClientRect(),n=document.querySelector('#d-now').getBoundingClientRect();return n.left>=w.left&&n.right<=w.right})()"); m.shot("monthly"); p.click("text=Show years only"); expect(mon.locator("thead th")).to_have_count(yr + 2 - 2014 + 1); p.locator(".mon [data-id='2014']").click(); expect(mon.locator("thead th")).to_have_count(yr + 2 - 2014 + 13); p.click("text=Show all months"); p.select_option("#d-go", "2015"); p.wait_for_timeout(100); m.shot('goto'); assert p.evaluate("(()=>{const w=document.querySelector('#d-wrap'),h=[...w.querySelectorAll('thead th')].find(x=>x.textContent.startsWith('Jan 2015'));return h.getBoundingClientRect().left-w.querySelector('thead th').getBoundingClientRect().right})()") < 3
        yrs = lambda s=p: s.locator(".mon thead th.yr").count(); p.select_option("#p-period", label="This year and last year"); assert yrs() == 3; cash = vals("Total operating expenses") if False else mon.locator("tr:has(th:text-is('Total operating expenses')) td.yr").nth(1).inner_text(); assert cash == "$310.00"; p.uncheck("#p-next"); assert yrs() == 2; p.wait_for_timeout(300); p.reload(); p.wait_for_selector(".mon"); assert yrs() == 2 and p.locator("#p-period").input_value() == "back:1"; p.select_option("#p-period", label="Choose years"); p.select_option("#p-from", "2016"); assert yrs() == yr - 2016 + 1; p.select_option("#p-to", "2015"); assert yrs() == 1; m.shot("period"); p.select_option("#p-period", label="All years"); p.check("#p-next"); assert yrs() == yr + 2 - 2014; p.wait_for_timeout(300)
        m.go("documents"); m.fill("Upload document", title="December statement", folder="Bank statements", access="All owners", f=str(pdf)); expect(p.locator("#de")).to_contain_text("Cover the bank"); p.check("#x-numbers_covered"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); m.do("Upload document", title="Old minutes", folder="Meeting minutes", document_date="2012-05-01", access="All owners", f=str(pdf))
        p.select_option("#d-year", label="2012"); expect(p.locator("#docs .item")).to_have_count(1); m.shot("records"); p.locator("#docs [data-a=editDoc]").click(); p.fill("#x-title", "Minutes, May 2012"); p.click("#ds"); expect(p.locator("#dlg")).to_be_hidden(); expect(p.locator("#docs")).to_contain_text("Minutes, May 2012")
        ow = Site(b, 390).sign_in("bo@example.test"); v = ow.p; v.wait_for_selector("#mc"); v.click("#own"); ow.go("documents"); expect(v.locator("main")).to_contain_text("Minutes, May 2012"); ow.go("dashboard"); expect(v.locator(".mon")).to_contain_text("Other units"); assert "Unit 101" not in v.inner_text(".mon") and (vals("Unit 2", v), vals("Other units", v)) in (("–", "$1,300.00"), ("$100.00", "$500.00")); assert v.locator("#p-period").input_value() == "all"; v.select_option("#p-period", label="This year"); v.uncheck("#p-next"); assert yrs(v) == 1; v.wait_for_timeout(300); assert not v.locator("#p-msg").inner_text(); ow.shot("owner-monthly"); ow.go("reports"); expect(v.locator("#report")).to_contain_text("Total assets"); expect(v.locator("text=Edit budget")).to_have_count(0); assert v.locator("#report").inner_text().count("$") > 10 and "does not balance" not in v.inner_text("#report"); ow.shot("owner-reports"); assert not v.evaluate("document.documentElement.scrollWidth>innerWidth"); assert m.errors == [] and ow.errors == []
        b.close()
def test_main_address_opens_the_portal():
    from functools import partial; from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer; import threading
    s = ThreadingHTTPServer(("127.0.0.1", 8140), partial(SimpleHTTPRequestHandler, directory=str(HERE.parent.parent))); threading.Thread(target=s.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        p = pw.chromium.launch(args=["--no-sandbox"]).new_page(); p.route("**/*", lambda r: r.continue_() if "127.0.0.1" in r.request.url else r.abort()); seen = []; p.on("request", lambda r: seen.append(r.url)); p.goto("http://127.0.0.1:8140/#error=x"); expect(p.locator("h1")).to_have_text("HOA portal"); expect(p.locator("#ge")).to_contain_text("expired"); assert "/portal/" in p.url
    s.shutdown()
def test_resend_sign_in_email(stack):
    with sync_playwright() as pw:
        x = Site(pw.chromium.launch(args=["--no-sandbox"]), 390); p = x.p; p.clock.install(); sent = []; p.on("request", lambda r: sent.append(1) if r.method == "POST" and "/otp" in r.url else None)
        p.goto(URL); p.fill("#em", "ann@example.test"); p.click("#gb"); b = p.locator("#again"); expect(b).to_be_disabled(); expect(b).to_contain_text("Resend email ("); p.clock.run_for(61000); expect(b).to_be_enabled(); expect(b).to_have_text("Resend email")
        b.click(); expect(p.locator("#gs")).to_contain_text("new email is on its way"); expect(b).to_be_disabled(); assert len(sent) == 2; x.shot("resend"); p.clock.run_for(61000)
        p.route("**/auth/v1/otp*", lambda r: r.fulfill(status=429, content_type="application/json", body='{"code":"over_email_send_rate_limit","message":"email rate limit exceeded"}')); b.click(); expect(p.locator("#ge")).to_contain_text("Wait an hour"); expect(b).to_be_enabled(); assert x.errors == []
