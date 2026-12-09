from db import connect, root
import sqlite3, os, time

os.umask(0o077)
dest = root / ("backup-" + time.strftime("%Y%m%d-%H%M%S") + ".db")
with connect() as db, sqlite3.connect(dest) as out:
    db.backup(out)
    if out.execute("pragma integrity_check").fetchone()[0] != "ok":
        raise RuntimeError("Повреждённая копия")
print(dest)
