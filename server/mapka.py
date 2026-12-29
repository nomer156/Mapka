"""Mapka device API. Bind to loopback behind an HTTPS reverse proxy."""
import base64
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.umask(0o077)
root = Path(os.environ.get("MAPKA_DATA", Path.home() / ".mapka"))
root.mkdir(mode=0o700, parents=True, exist_ok=True)
site = os.environ.get("MAPKA_SITE", "https://nomer156.github.io/Mapka/").rstrip("/") + "/"
origin = "/".join(site.split("/")[:3])
limit = 12 * 1024 * 1024


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def connect():
    db = sqlite3.connect(root / "devices.db", timeout=10)
    db.row_factory = sqlite3.Row
    return db


def init():
    with closing(connect()) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS devices (
            id INTEGER PRIMARY KEY, label TEXT NOT NULL, invite TEXT UNIQUE,
            expires INTEGER, token TEXT UNIQUE, version TEXT, payload BLOB)""")


def invite(label):
    key = root / "team.key"
    if not key.exists():
        with closing(connect()) as db, db:
            if db.execute("SELECT COUNT(*) FROM devices").fetchone()[0]:
                raise SystemExit("Restore team.key before continuing")
        with key.open("x") as f:
            f.write(secrets.token_urlsafe(32))
    code = secrets.token_urlsafe(32)
    with closing(connect()) as db, db:
        cur = db.execute("INSERT INTO devices(label,invite,expires) VALUES (?,?,?)",
                         (label, digest(code), int(time.time()) + 86400))
    print("Device", cur.lastrowid)
    print(site + "#join=" + code + "." + key.read_text().strip())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, value=None):
        data = json.dumps(value, ensure_ascii=False).encode() if value is not None else b""
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def do_OPTIONS(self):
        self.reply(204)

    def handle_api(self):
        if self.headers.get("Origin", origin) != origin:
            return self.reply(403)
        if not self.path.startswith("/mapka-api/"):
            return self.reply(404)
        path = self.path[len("/mapka-api/"):]
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer ") or len(auth) != 50:
            return self.reply(401)
        token = digest(auth[7:])
        try:
            with closing(connect()) as db, db:
                if self.command == "POST" and path == "join":
                    secret = secrets.token_urlsafe(32)
                    row = db.execute("""UPDATE devices SET invite=NULL, token=?
                        WHERE invite=? AND expires>? RETURNING id,label""",
                                     (digest(secret), token, int(time.time()))).fetchone()
                    if not row:
                        return self.reply(401)
                    db.commit()
                    return self.reply(200, dict(row, token=secret))
                row = db.execute("SELECT id FROM devices WHERE token=?", (token,)).fetchone()
                if not row:
                    return self.reply(401)
                if self.command == "GET" and path == "index":
                    files = db.execute("""SELECT id,version,length(payload) AS size
                        FROM devices WHERE token IS NOT NULL AND version IS NOT NULL""")
                    return self.reply(200, {"files": [dict(f) for f in files],
                        "tiles": os.environ.get("MAPKA_TILES", "")})
                if self.command == "GET" and path.startswith("snapshot/"):
                    f = db.execute("""SELECT payload FROM devices
                        WHERE version=? AND token IS NOT NULL""", (path.split("/", 1)[1],)).fetchone()
                    if not f:
                        return self.reply(404)
                    return self.reply(200, base64.b64encode(f[0]).decode())
                if self.command == "PUT" and path == "mine":
                    n = int(self.headers.get("Content-Length", "0"))
                    if not 0 < n <= limit * 4 // 3 + 256:
                        return self.reply(413)
                    body = json.loads(self.rfile.read(n))
                    payload = base64.b64decode(body["content"], validate=True)
                    if not 28 <= len(payload) <= limit:
                        return self.reply(400)
                    version = secrets.token_hex(24)
                    changed = db.execute("""UPDATE devices SET payload=?,version=?
                        WHERE token=? AND version IS ?""", (payload, version, token, body.get("version")))
                    if not changed.rowcount:
                        return self.reply(409)
                    db.commit()
                    return self.reply(200, version)
            self.reply(404)
        except (ValueError, KeyError, TypeError):
            self.reply(400)
        except sqlite3.Error:
            self.reply(503)

    do_GET = do_PUT = do_POST = handle_api


if __name__ == "__main__":
    init()
    cmd = sys.argv[1:]
    if cmd == ["serve"]:
        ThreadingHTTPServer(("127.0.0.1", int(os.getenv("MAPKA_PORT", "8787"))), Handler).serve_forever()
    elif len(cmd) == 2 and cmd[0] == "invite":
        invite(cmd[1][:80])
    elif len(cmd) == 2 and cmd[0] == "revoke":
        with closing(connect()) as db, db:
            db.execute("UPDATE devices SET token=NULL,invite=NULL WHERE id=?", (int(cmd[1]),))
    else:
        raise SystemExit("serve | invite NAME | revoke ID")
