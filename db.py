import os, sqlite3, time, secrets, hashlib, json
from pathlib import Path
from flask import g, abort
from dotenv import load_dotenv

load_dotenv()
root = Path(os.getenv("DATA_DIR", "data"))
root.mkdir(mode=0o700, parents=True, exist_ok=True)


def connect():
    c = sqlite3.connect(root / "rich.db", timeout=15)
    c.row_factory = sqlite3.Row
    c.execute("pragma foreign_keys=on")
    return c


def migrate():
    with connect() as c:
        for f in sorted(Path("migrations").glob("*.sql")):
            if int(f.stem) > c.execute("pragma user_version").fetchone()[0]:
                c.executescript(f.read_text())


def now():
    return int(time.time())


def token():
    return secrets.token_urlsafe(32)


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def run(s, *a):
    return g.db.execute(s, a)


def one(s, *a):
    r = run(s, *a).fetchone()
    return dict(r) if r else None


def rows(s, *a):
    return [dict(x) for x in run(s, *a)]


def require(test, msg="Доступ закрыт", code=403):
    if not test:
        abort(code, msg)


def log(pid, event):
    run(
        "insert into audit values(?,?,?,?)",
        pid,
        g.user["name"] if g.user else "По ссылке",
        now(),
        event,
    )


def notify(uid, kind):
    run("insert into notices(uid,at,kind,sent) values(?,?,?,0)", uid, now(), kind)
