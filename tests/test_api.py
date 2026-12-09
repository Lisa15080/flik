import os, tempfile, uuid, io, time, json, sqlite3
from pathlib import Path
import pytest

tmp = tempfile.TemporaryDirectory()
os.environ.update(
    AUTH_MODE="sms",
    DATA_DIR=tmp.name,
    APP_URL="http://localhost:8787",
    SECURE_COOKIE="0",
    SMTP_HOST="",
    SMS_RU_API_ID="",
    VAPID_PRIVATE="",
)
from app import app, buckets
from scheduler import tick
from schema import labels, public, groups

app.testing = True


def call(c, path, body=None, method=None, status=200):
    r = c.open(
        "/api/" + path,
        method=method or ("POST" if body is not None else "GET"),
        json=body,
        headers={"X-Rich": "1"},
    )
    assert r.status_code == status, (r.status_code, r.data[:500])
    return r.json if r.is_json else r.data


def register(role="chief", invite="", email=""):
    c = app.test_client()
    d = dict(
        phone="+79" + str(uuid.uuid4().int)[:9],
        first="Иван",
        last="Фролов",
        password="MyPassword111",
        role=role,
        invite=invite,
        agency="Тест",
        email=email,
    )
    r = call(c, "auth/register", d)
    step = call(c, "auth/confirm", dict(challenge=r["challenge"], code=r["demoCode"]))
    if email:
        confirm_email(c, step, email)
    return c, d


def confirm_email(c, r, email):
    from db import digest
    from email.parser import BytesParser
    from email.policy import default
    import re

    mail = BytesParser(policy=default).parsebytes(
        (Path(tmp.name) / ("mail-" + digest(email)[:12] + ".eml")).read_bytes()
    )
    code = re.search(r"\d{6}", mail.get_content())[0]
    call(c, "auth/confirm", dict(challenge=r["challenge"], code=code))


@pytest.fixture()
def pair():
    buckets.clear()
    a, d = register()
    b, _ = register()
    path = "properties/" + str(uuid.uuid4())
    data = dict(
        address=dict(street="Невский", house="7"),
        price=dict(price=12345678),
        main=dict(rooms=3, floor=2),
        area=dict(area=81.5),
        owners=[dict(name="SECRET", age=30), dict(name="SECOND")],
        minimum=dict(min=11111),
        rooms=[dict(name="Кухня"), dict(name="Зал")],
        notes=dict(fears="HIDDEN"),
    )
    call(a, path, dict(version=0, status=0, data=data), "PUT")
    return a, b, path, d


def test_auth(pair):
    a, b, path, d = pair
    me = call(a, "me")
    c = app.test_client()
    call(c, "auth/login", d)
    assert len(call(c, "me")["sessions"]) == 2
    call(c, "account/revoke", dict(id=me["sessions"][0]["id"]))
    call(a, path, status=401)
    call(c, "auth/forgot", d)
    import re

    step = call(c, "auth/forgot", d)
    code = re.search(
        r"\d{6}", (Path(tmp.name) / "sms-local.log").read_text().splitlines()[-1]
    )[0]
    req = dict(challenge=step["challenge"], code=code, password="NewPassword123")
    call(a, "auth/confirm", req)
    call(c, "me", status=401)
    call(a, "auth/confirm", req, status=400)
    call(a, "account/logout", {})
    call(a, "me", status=401)


def test_edit(pair):
    a, b, path, d = pair
    assert len(call(a, "properties?tab=draft")["items"]) == 1
    second = app.test_client()
    call(second, "auth/login", d)
    p = call(second, path)
    assert len(p["data"]["rooms"]) == len(p["data"]["owners"]) == 2
    call(
        second,
        path,
        dict(
            version=1,
            status=4,
            data=dict(
                price=dict(price=10500000),
                meetings=[dict(goal=str(i)) for i in range(75)],
            ),
        ),
        "PUT",
    )
    call(a, path, dict(version=1, status=2, data={}), "PUT", 409)
    p = call(a, path)
    assert (
        len(p["data"]["meetings"]) == 75
        and p["history"][0]["delta"] == 10500000 - 12345678
    )
    assert p["data"]["terms"]["initial"] == 12345678
    call(a, path + "/history", dict(at="2024-01-02T00:00:00", old=10, new=15))
    assert len(call(a, path)["history"]) == 3
    call(a, path, dict(version=2, status=9, data={}), "PUT")
    assert call(a, "properties?tab=archive")["items"]
    call(a, path, method="DELETE")
    call(a, path, status=404)


def upload(c, path, section="photos"):
    fid = str(uuid.uuid4())
    with open("static/interior.jpg", "rb") as f:
        r = c.post(
            "/api/" + path + "/files",
            headers={"X-Rich": "1"},
            data=dict(section=section, id=fid, category="Фото", file=(f, "image.jpg")),
        )
    assert r.status_code == 200, r.data
    return fid


def test_rights(pair):
    a, b, path, d = pair
    anon = app.test_client()
    call(b, path, status=403)
    call(b, path, {}, "DELETE", 403)
    call(b, path, dict(data={}, version=1), "PUT", 403)
    assert call(b, "properties?tab=draft")["items"] == []
    f = upload(a, path)
    upload(a, path, "docs")
    spec = dict(mask=["area", "photos"], selection=[f])
    key = call(a, path + "/grants", spec)["key"]
    view = call(anon, "link", dict(key=key))
    assert (
        set(view["data"]) == {"area"}
        and len(view["files"]) == 1
        and "SECRET" not in str(view)
    )
    ticket = "file/" + view["files"][0]["ticket"]
    assert call(anon, ticket)[:2] == b"\xff\xd8"
    private = call(a, path + "/grants", dict(mask=["owners"], selection=[]))["key"]
    call(anon, "link", dict(key=private), status=401)
    uid = call(b, "me")["id"]
    call(a, path + "/grants", dict(**spec, recipient=uid, role="comment"))
    call(b, path + "/comments", dict(body="Комментарий"))
    call(b, path, dict(version=1, data={}), "PUT", 403)
    call(a, path + "/grants", dict(**spec, recipient=uid, role="edit"))
    assert call(b, "properties?tab=shared")["items"]
    call(b, path, dict(version=1, data=dict(owners=[])), "PUT", 403)
    call(b, path, dict(version=1, data=dict(area=dict(area=51))), "PUT")
    assert (
        call(a, path)["data"]["area"]["area"] == 51 and call(a, path)["data"]["owners"]
    )
    call(b, path + "/grants", spec, status=403)
    doc = call(a, path)["files"][1]
    call(b, "file/" + doc["ticket"], status=403)
    for item in call(a, path + "/grants")["items"]:
        call(a, path + "/grants", {"delete": item["id"]})
    call(b, path, status=403)
    call(anon, ticket, status=403)
    call(anon, "link", dict(key=key), status=404)


def test_schedule(pair):
    a, b, path, d = pair
    t = dict(title="Звонок", due=int(time.time()) + 900, repeat=7)
    call(a, path + "/tasks", t)
    t = call(a, "tasks")[0]["tasks"][0]
    t["due"] = int(time.time()) - 10
    call(a, path + "/tasks", t)
    tick()
    tick()
    assert len(call(a, "me")["notices"]) == 1
    t["done"] = True
    call(a, path + "/tasks", t)
    assert len(call(a, path)["tasks"]) == 2
    call(b, path + "/tasks", t, status=403)


def test_pdf(pair):
    a, b, path, d = pair
    fid = upload(a, path)
    for mode, mask in [
        ("full", list(labels)),
        ("presentation", public),
        ("select", ["area"]),
    ]:
        data = call(a, path + "/pdf", dict(mode=mode, mask=mask, selection=[fid]))
        assert data.startswith(b"%PDF")
        if os.getenv("QA_PDF"):
            Path("/tmp/rich-" + mode + ".pdf").write_bytes(data)


def test_volume(pair):
    a, b, path, d = pair
    for i in range(125):
        call(
            a,
            "properties/" + str(uuid.uuid4()),
            dict(version=0, status=4, data={"main": {"rooms": i}}),
            "PUT",
        )
    for i in range(12):
        upload(a, path)
    assert len(call(a, path)["files"]) == 12
    assert [
        len(call(a, "properties?offset=" + str(offset))["items"])
        for offset in range(0, 125, 40)
    ] == [40, 40, 40, 5]


def test_private_comments_and_expiry(pair):
    a, b, path, d = pair
    call(
        a,
        path,
        dict(
            version=1,
            data={
                "main": {"rooms": 2, "rooms__note": "INTERNAL"},
                "rooms": [{"name": "Кухня", "comment": "PRIVATE"}],
            },
        ),
        "PUT",
    )
    spec = dict(mask=["main", "rooms"], selection=[])
    key = call(a, path + "/grants", spec)["key"]
    view = call(app.test_client(), "link", dict(key=key))
    assert "INTERNAL" not in str(view) and "PRIVATE" not in str(view)
    call(a, path + "/grants", dict(**spec, expires=int(time.time()) - 10), status=400)
    call(a, path + "/grants", dict(**spec, recipient=call(b, "me")["id"], role="edit"))
    call(b, path, dict(version=2, data={"main": {"rooms": 4}}), "PUT")
    assert call(a, path)["data"]["main"]["rooms__note"] == "INTERNAL"


def test_validation_and_retry(pair):
    a, b, path, d = pair
    call(a, path, dict(version=1, data={"main": {"rooms": "1"}}), "PUT", 400)
    body = dict(version=1, mutation=str(uuid.uuid4()), data={"price": {"price": 0}})
    for i in range(2):
        assert call(a, path, body, "PUT")["version"] == 2
    assert len(call(a, path)["history"]) == 2
    assert a.put("/api/" + path, json=body).status_code == 403
    assert a.get("/api/me", headers={"X-Agent": "wrong"}).status_code == 401
    r = a.post(
        "/api/" + path + "/files",
        headers={"X-Rich": "1"},
        data=dict(
            section="photos",
            id=str(uuid.uuid4()),
            category="Фото",
            file=(io.BytesIO(b"bad data"), "image.jpg"),
        ),
    )
    assert r.status_code == 400
    assert (
        a.get("/openapi.json").json["components"]["schemas"]["main"]["properties"][
            "rooms"
        ]["type"]
        == "integer"
    )


def test_org(pair):
    chief, b, path, _ = pair

    def invite(c, role):
        return call(c, "account/invite", dict(role=role))["code"]

    manager, _ = register("manager", invite(chief, "manager"))
    code = invite(manager, "agent")
    agent, reg = register("agent", code)
    reg["phone"] = "+79111111111"
    call(b, "auth/register", reg, status=400)
    call(agent, "account/invite", dict(role="agent"), status=403)
    call(manager, "account/invite", dict(role="manager"), status=403)
    path2 = "properties/" + str(uuid.uuid4())
    call(
        agent,
        path2,
        dict(
            data={"main": {"type": "Коммерческая", "commercial": "Склад"}},
            version=0,
            status=4,
        ),
        "PUT",
    )
    upload(agent, path2)
    for c in [manager, chief]:
        view = call(c, path2)
        assert view["role"] == "view"
        assert call(c, "file/" + view["files"][0]["ticket"]).startswith(b"\xff\xd8")
        assert path2.endswith(call(c, "properties?tab=team")["items"][0]["id"])
        call(c, path2, dict(version=1, data={}), "PUT", 403)
    call(b, path2, status=403)
    call(manager, path, status=403)
    direct, _ = register("agent", invite(chief, "agent"))
    path3 = "properties/" + str(uuid.uuid4())
    call(direct, path3, dict(data={}, version=0), "PUT")
    call(manager, path3, status=403)
    call(chief, path3)


def test_private_and_second_factor(pair):
    a, b, path, d = pair
    personal, _ = register("personal")
    for url in [
        "tasks",
        "properties?tab=team",
        "properties?tab=shared",
        "properties?tab=draft",
    ]:
        call(personal, url, status=403)
    email = "test2fa@example.com"
    other, reg = register(email=email)
    call(other, "account/logout", {})
    step = call(other, "auth/login", reg)
    assert step["channel"] == "email"
    call(other, "me", status=401)
    confirm_email(other, step, email)
    assert call(other, "me")["twofa"]


def test_personal_task_and_feeds(pair):
    a, b, path, d = pair
    task = dict(title="Задача без объекта", due=int(time.time()) + 600)
    tid = call(a, "tasks", task)["id"]
    call(b, "tasks", dict(task, id=tid, done=True), status=403)
    call(
        a,
        path,
        dict(
            version=1,
            data=dict(meetings=[dict(type="Встреча в офисе", date="2026-12-15T12:15")]),
        ),
        "PUT",
    )
    key = call(a, "feeds", dict(kind="calendar"))["key"]
    public = app.test_client()
    raw = call(public, "feed/" + key + ".ics").decode()
    assert "Встреча в офисе" in raw and task["title"] in raw and "SECRET" not in raw
    widget = call(a, "feeds", dict(kind="widget"))["key"]
    assert call(public, "feed/" + widget)["events"]
    call(a, "tasks", dict(task, id=tid, done=True))
    assert task["title"] not in call(public, "feed/" + key + ".ics").decode()
    call(a, "tasks", dict(task, id=tid, done=False, due=int(time.time()) - 10))
    tick()
    assert call(public, "feed/" + widget)["overdue"] == 1
    assert "Задача" in (Path(tmp.name) / "sms-local.log").read_text()
    call(a, "feeds", dict(kind="calendar", revoke=True))
    call(public, "feed/" + key + ".ics", status=404)


def test_map_privacy(pair):
    a, b, path, d = pair
    pin = dict(x=30.1, y=59.9)
    call(a, "pins/" + path.split("/")[1], pin, "PUT")
    assert call(a, "properties?tab=draft")["items"][0]["pin"] == pin
    call(b, "pins/" + path.split("/")[1], pin, "PUT", 403)
    key = call(a, path + "/grants", dict(mask=["area", "address"], selection=[]))["key"]
    assert "pin" not in call(b, "link", dict(key=key))


def test_legacy_migration():
    from db import connect
    from identity import password

    buckets.clear()
    with connect() as db:
        db.execute(
            "insert into users(id,email,name,password,first,last) values(?,?,?,?,?,?)",
            (
                "oldid",
                "old@example.com",
                "Иван Фролов",
                password("MyPassword111"),
                "Иван",
                "Фролов",
            ),
        )
        db.execute(
            "insert into properties(id,owner,version,status,created,updated) values('oldproperty123','oldid',1,4,0,0)"
        )
    c = app.test_client()
    call(c, "auth/login", dict(phone="old@example.com", password="MyPassword111"))
    step = call(c, "account/bind", dict(old="MyPassword111", phone="+79998887766"))
    call(c, "auth/confirm", dict(challenge=step["challenge"], code=step["demoCode"]))
    call(c, "account/role", dict(old="MyPassword111", role="chief", agency="Компания"))
    assert call(c, "me")["role"] == "chief"
    assert call(c, "properties")["items"][0]["id"] == "oldproperty123"
    call(c, "account/logout", {})
    call(c, "auth/login", dict(phone="89998887766", password="MyPassword111"))
    assert call(c, "me")["id"] == "oldid"


def test_invite_mode(monkeypatch, tmp_path):
    import db, identity, importlib
    mod = importlib.import_module('app')
    monkeypatch.setattr(db, 'root', tmp_path)
    monkeypatch.setattr(identity, 'invite_only', True)
    monkeypatch.setattr(mod, 'invite_only', True)
    monkeypatch.setattr(identity, 'local', False)
    monkeypatch.setattr(identity, 'secure', True)
    monkeypatch.setattr(mod, 'local', False)
    def no_message(*args, **kwargs):
        pytest.fail('Invitation mode must not send SMS or email')
    monkeypatch.setattr(identity, 'sms', no_message)
    monkeypatch.setattr(identity, 'email_code', no_message)
    monkeypatch.setenv('CHIEF_SETUP_CODE', 'setup-' + 'a'*32)
    monkeypatch.setenv('CHIEF_RECOVERY_CODE', 'recovery-' + 'b'*32)
    monkeypatch.setenv('CHIEF_RECOVERY_PHONE', '+79990000001')
    db.migrate()
    buckets.clear()
    def user(n, role, **kw):
        return dict(first='Иван', last='Тест', phone=f'+7999000000{n}', password='MyPassword111', role=role, agency='Рич', **kw)
    chief, manager, agent, outsider = [app.test_client() for _ in range(4)]
    assert call(chief, 'auth/config')['inviteOnly']
    call(chief, 'auth/register', user(1,'chief'), status=403)
    call(chief, 'auth/register', user(1,'chief', setupCode='setup-'+'a'*32))
    assert call(chief, 'me')['role']=='chief'
    call(outsider, 'auth/register', user(4,'chief', setupCode='setup-'+'a'*32), status=403)
    call(outsider, 'auth/register', user(4,'personal'), status=403)
    code=call(chief,'account/invite',{'role':'manager'})['code']
    call(manager,'auth/register', user(2,'manager',invite=code))
    call(outsider,'auth/register',user(4,'manager',invite=code),status=400)
    call(manager,'account/invite',{'role':'manager'},status=403)
    code=call(manager,'account/invite',{'role':'agent'})['code']
    call(agent,'auth/register',user(3,'agent',invite=code))
    call(agent,'account/issueReset',{'phone':'+79990000002','old':'MyPassword111'},status=403)
    call(manager,'account/issueReset',{'phone':'+79990000001','old':'MyPassword111'},status=403)
    reset=call(manager,'account/issueReset',{'phone':'+79990000003','old':'MyPassword111'})['code']
    req=dict(phone='+79990000003',code=reset,password='NewPassword123')
    call(outsider,'auth/forgot',dict(req,code='x'*32),status=400)
    call(outsider,'auth/forgot',req)
    call(agent,'me',status=401)
    call(outsider,'auth/forgot',req,status=400)
    call(agent,'auth/login',user(3,'agent'),status=401)
    call(agent,'auth/login',dict(user(3,'agent'),password='NewPassword123'))
    assert call(agent,'me')['role']=='agent'
    buckets.clear()
    recovery=dict(phone='+79990000001',code='recovery-'+'b'*32,password='ChiefNew12345')
    call(outsider,'auth/forgot',recovery)
    call(chief,'me',status=401)
    call(outsider,'auth/forgot',recovery,status=400)
    call(chief,'auth/login',dict(user(1,'chief'),password='ChiefNew12345'))
