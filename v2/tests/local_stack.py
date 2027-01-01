"""Local stand-in for Supabase: real PostgREST and PostgreSQL, simplified sign-in and storage. For tests only."""
import base64, hashlib, hmac, json, os, pathlib, time, urllib.request, urllib.error, uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse
import psycopg
DSN, SECRET, REST, PORT = os.environ["TEST_DSN"], os.environ["JWT_SECRET"], os.environ["REST_URL"], int(os.environ["PORT"])
APP = str(pathlib.Path(__file__).parent.parent.parent / "portal"); FACTORS, FILES, CODE = {}, {}, "123456"
b = lambda x: base64.urlsafe_b64encode(x).rstrip(b"=").decode()
def token(u, email, aal):
    h, p = b(b'{"alg":"HS256","typ":"JWT"}'), b(json.dumps({"sub": u, "email": email, "role": "authenticated", "aal": aal, "amr": [{"method": "otp", "timestamp": int(time.time())}], "session_id": str(uuid.uuid4()), "exp": int(time.time()) + 3600}).encode())
    return f"{h}.{p}." + b(hmac.new(SECRET.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())
def claims(h):
    try: return json.loads(base64.urlsafe_b64decode(h.headers["Authorization"].split(".")[1] + "=="))
    except Exception: return {}
def user(u, email): return {"id": u, "aud": "authenticated", "role": "authenticated", "email": email, "factors": FACTORS.get(u, []), "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z"}
def session(u, email, aal): return {"access_token": token(u, email, aal), "token_type": "bearer", "expires_in": 3600, "expires_at": int(time.time()) + 3600, "refresh_token": "r", "user": user(u, email)}
def plain(raw, kind):
    """The file inside a multipart upload."""
    if "boundary=" not in kind: return raw
    mark = b"--" + kind.split("boundary=")[1].strip('"').encode(); return next((x.split(b"\r\n\r\n", 1)[1].rsplit(b"\r\n", 1)[0] for x in raw.split(mark) if b"filename=" in x.split(b"\r\n\r\n", 1)[0]), raw)
class H(SimpleHTTPRequestHandler):
    def __init__(self, *a): super().__init__(*a, directory=APP)
    def log_message(self, *a): pass
    def out(self, d, s=200): r = json.dumps(d).encode(); self.send_response(s); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(r))); self.end_headers(); self.wfile.write(r)
    def sql(self, c, q, *a):
        with psycopg.connect(DSN) as x: x.execute("select set_config('request.jwt.claims',%s,true)", (json.dumps(c),)); x.execute("set local role " + ("authenticated" if c.get("sub") else "anon")); r = x.execute(q, a); return r.fetchall() if r.description else r.rowcount
    def go(self):
        p, n = urlparse(self.path).path, int(self.headers.get("Content-Length") or 0); raw = self.rfile.read(n); m = self.command
        if p == "/config.js": r = b"window.PORTAL={url:location.origin,key:'sb_publishable_test',pageRows:5};"; self.send_response(200); self.send_header("Content-Type", "text/javascript"); self.end_headers(); return self.wfile.write(r)
        if p.startswith("/rest/v1/"):
            q = urllib.request.Request(REST + self.path[8:], data=raw or None, method=m, headers={k: v for k, v in self.headers.items() if k.lower() in ("authorization", "content-type", "prefer", "accept", "range", "accept-profile", "content-profile") and "sb_publishable" not in v})
            try: r = urllib.request.urlopen(q)
            except urllib.error.HTTPError as e: r = e
            d = r.read(); self.send_response(r.status); [self.send_header(k, v) for k, v in r.headers.items() if k.lower() in ("content-type", "content-range")]; self.send_header("Content-Length", str(len(d))); self.end_headers(); return self.wfile.write(d)
        c = claims(self); u, email = c.get("sub"), c.get("email")
        if p.startswith("/auth/v1/"):
            p, d = p[9:], json.loads(raw or b"{}")
            if p == "otp": return self.out({})
            if p == "verify":
                if d["token"] != CODE: return self.out({"code": "otp_expired", "message": "bad"}, 403)
                with psycopg.connect(DSN, autocommit=True) as x: r = x.execute("select id::text from auth.users where email=%s", (d["email"],)).fetchone() or x.execute("insert into auth.users(id,email) values (gen_random_uuid(),%s) returning id::text", (d["email"],)).fetchone()
                return self.out(session(r[0], d["email"], "aal1"))
            if p == "user": return self.out(user(u, email))
            if p == "logout": return self.out({}, 200)
            if p == "factors": f = {"id": str(uuid.uuid4()), "status": "unverified", "factor_type": "totp", "friendly_name": "a"}; FACTORS.setdefault(u, []).append(f); return self.out({**f, "type": "totp", "totp": {"qr_code": "<svg xmlns='http://www.w3.org/2000/svg'/>", "secret": "ABC", "uri": "otpauth://x"}})
            if p.endswith("/challenge"): return self.out({"id": str(uuid.uuid4()), "type": "totp", "expires_at": int(time.time()) + 300})
            if p.endswith("/verify"):
                if d["code"] != CODE: return self.out({"code": "mfa_verification_failed", "message": "bad"}, 422)
                for f in FACTORS[u]: f["status"] = "verified"
                return self.out(session(u, email, "aal2"))
            if m == "DELETE": FACTORS[u] = [f for f in FACTORS[u] if f["id"] not in p]; return self.out({"id": "x"})
        if p.startswith("/storage/v1/object/"):
            p = unquote(p[19:])
            try:
                if p.startswith("sign/"):
                    f = p[15:]; return self.out({"signedURL": f"/object/file/{f}?token=t"}) if self.sql(c, "select 1 from storage.objects where name=%s", f) else self.out({"statusCode": "404", "error": "not_found", "message": "Object not found"}, 400)
                if p.startswith("file/"): self.send_response(200); self.end_headers(); return self.wfile.write(FILES[p[5:]])
                if m == "GET" and p.startswith("documents/"):
                    f = p[10:]
                    if not self.sql(c, "select 1 from storage.objects where name=%s", f): return self.out({"statusCode": "404", "error": "not_found", "message": "Object not found"}, 400)
                    self.send_response(200); self.send_header("Content-Type", "application/pdf" if f.endswith(".pdf") else "image/png"); self.send_header("Content-Length", str(len(FILES[f]))); self.end_headers(); return self.wfile.write(FILES[f])
                if m == "DELETE": [self.sql(c, "delete from storage.objects where name=%s", f) for f in json.loads(raw)["prefixes"]]; return self.out([])
                self.sql(c, "insert into storage.objects(bucket_id,name) values ('documents',%s)", p[10:]); FILES[p[10:]] = plain(raw, self.headers.get("Content-Type") or ""); return self.out({"Key": p, "Id": str(uuid.uuid4())})
            except psycopg.Error as e: return self.out({"statusCode": "403", "error": "Unauthorized", "message": str(e)}, 400)
        if m == "GET": return super().do_GET()
        self.out({}, 404)
    do_GET = do_POST = do_PATCH = do_DELETE = do_PUT = go
if __name__ == "__main__": ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
