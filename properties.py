from flask import Blueprint, request, Response, send_file
from itsdangerous import URLSafeTimedSerializer, BadData
from datetime import datetime, timezone
from PIL import Image, ImageOps
from io import BytesIO
import re, math
from db import *
from schema import groups, labels, public, statuses

api = Blueprint("api", __name__, url_prefix="/api")
signer = URLSafeTimedSerializer(token())


def photo(raw):
    try:
        im = Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"])
        require(im.width * im.height < 55000000, "Слишком большое разрешение", 400)
        im = ImageOps.exif_transpose(im).convert("RGB")
        out = []
        for size in (2560, 640):
            im.thumbnail((size, size))
            buf = BytesIO()
            im.save(buf, "JPEG", quality=87)
            out.append(buf.getvalue())
        return out
    except (OSError, ValueError, Image.DecompressionBombError):
        abort(400, "Нужна фотография JPEG, PNG или WebP")


def access(pid, write=False, owner=False, secret=None):
    p = one("select * from properties where id=?", pid)
    require(p, "Объект недоступен", 404)
    if not secret and p["owner"] == g.uid:
        return p, dict(role="owner", mask=list(labels), selection=None, id="")
    if (
        not secret
        and not owner
        and not write
        and g.user
        and g.user["role"] in ("chief", "manager")
    ):
        agent = one(
            "select * from users where id=? and agency=?", p["owner"], g.user["agency"]
        )
        if agent and (
            g.user["role"] == "chief"
            or (agent["manager"] == g.uid and agent["role"] == "agent")
        ):
            return p, dict(role="view", mask=list(labels), selection=None, id="team")
    if not secret:
        require(not g.user or g.user["role"] != "personal")
    require(not owner)
    a = one(
        "select * from grants where pid=? and "
        + ("secret=?" if secret else "recipient=?"),
        pid,
        digest(secret) if secret else g.uid,
    )
    require(a and (not a["expires"] or a["expires"] > now()))
    if a["login"]:
        require(g.uid, "Требуется вход", 401)
    require(not write or a["role"] == "edit")
    for k in ("mask", "selection"):
        a[k] = json.loads(a[k])
    return p, a


def permitted(f, a):
    return f["section"] in a["mask"] and (
        a["selection"] is None or f["id"] in a["selection"]
    )


def project(p, a, summary=False):
    pid = p["id"]
    mask = set(a["mask"])
    own = a["role"] == "owner"
    result = dict(id=pid, role=a["role"], mask=list(mask), data={}, files=[])
    if not a.get("secret") and "address" in mask:
        result["pin"] = one("select x,y from pins where pid=?", pid)
    if a["id"] == "team":
        result["agentName"] = one("select name from users where id=?", p["owner"])[
            "name"
        ]
    if not a.get("secret"):
        result.update(
            version=p["version"],
            updated=p["updated"],
            created=p["created"],
            status=p["status"],
            position=p["position"] if own else 0,
        )
    if summary:
        mask &= set("location address area main price owners".split())
    for s in run("select * from sections where pid=? order by section,seq", pid):
        k = s["section"]
        if k not in mask:
            continue
        row = json.loads(s["body"])
        if "notes" not in mask:
            row = {
                name: value
                for name, value in row.items()
                if not name.endswith("__note")
                and not (k == "rooms" and name == "comment")
            }
        if groups[k]["add"]:
            result["data"].setdefault(k, []).append(row)
        else:
            result["data"][k] = row
    for f in rows(
        "select id,section,anchor,category,caption,sort,cover,mime from files where pid=? order by sort,rowid",
        pid,
    ):
        if not permitted(f, a) or summary and f["section"] != "photos":
            continue
        if summary and result["files"] and not f["cover"]:
            continue
        if summary:
            result["files"] = []
        if "notes" not in mask:
            f.pop("anchor", None)
        f["ticket"] = signer.dumps(
            [
                pid,
                f["id"],
                a["id"],
                g.uid if not a.get("secret") or a["login"] else None,
            ]
        )
        result["files"].append(f)
    if "tasks" in a["mask"]:
        result["tasks"] = rows("select * from tasks where pid=? order by due", pid)
    if "agent" in mask:
        u = one("select name,settings,phone from users where id=?", p["owner"])
        result["agent"] = dict(
            name=u["name"],
            phone=u["phone"] or json.loads(u["settings"]).get("phone", ""),
        )
    if "history" in mask:
        result["history"] = rows(
            "select * from prices where pid=? order by at desc,id desc", pid
        )
    if "comments" in mask:
        result["comments"] = rows(
            "select * from comments where pid=? order by at desc", pid
        )
    return result


@api.get("/properties")
def portfolio():
    tab = request.args.get("tab", "mine")
    role = g.user["role"]
    offset = max(0, int(request.args.get("offset", 0)))
    if tab == "team":
        require(role in ("chief", "manager"))
        sql = (
            "owner in (select id from users where agency=? and id!=?"
            + (" and manager=? and role='agent'" if role == "manager" else "")
            + ")"
        )
        args = [g.user["agency"], g.uid] + ([g.uid] if role == "manager" else [])
    elif tab == "shared":
        require(role != "personal")
        sql = "id in (select pid from grants where recipient=? and (expires=0 or expires>?))"
        args = [g.uid, now()]
    else:
        if role == "personal":
            require(tab in ("all", "mine"))
        where = {
            "draft": "status=0",
            "archive": "status=9",
            "mine": "status between 1 and 8",
            "all": "1",
        }.get(tab, "status between 1 and 8")
        sql = "owner=? and " + ("1" if role == "personal" else where)
        args = [g.uid]
    ids = rows(
        "select id from properties where "
        + sql
        + " order by updated desc,id limit 41 offset ?",
        *args,
        offset,
    )
    return dict(
        items=[project(*access(i["id"]), True) for i in ids[:40]], more=len(ids) > 40
    )


@api.get("/properties/<pid>")
def read(pid):
    p, a = access(pid)
    log(pid, "Просмотр")
    return project(p, a)


def validate(key, r):
    fields = groups[key]["fields"]
    require(isinstance(r, dict), "Неверный формат раздела", 400)
    for k, v in r.items():
        if k == "_id":
            require(re.fullmatch("[a-z0-9-]{8,50}", v))
            continue
        field = fields.get(k.split("__")[0])
        require(
            field and len(json.dumps(v, ensure_ascii=False)) < 30000,
            "Неверное поле",
            400,
        )
        if "__" in k:
            require(k.endswith(("__more", "__note")) and isinstance(v, str))
            continue
        t = field["type"]
        if t in ("num", "int"):
            require(
                type(v) in (float, int)
                and math.isfinite(v)
                and abs(v) < 1e15
                and (v >= 0 or k in ("lat", "lng", "floor"))
                and (t != "int" or int(v) == v),
                "Проверьте числовые значения",
                400,
            )
        elif t.startswith("*"):
            require(isinstance(v, list) and all(isinstance(z, str) for z in v))
        else:
            require(isinstance(v, str))


def record(pid, old, new, d, manual=False):
    delta = new - old if old != None and new != None else None
    at = (
        datetime.fromisoformat(d["at"]).isoformat()
        if manual
        else datetime.now(timezone.utc).isoformat()
    )
    run(
        "insert into prices(pid,author,at,old,new,delta,percent,reason,comment,manual) values(?,?,?,?,?,?,?,?,?,?)",
        pid,
        g.user["name"],
        at,
        old,
        new,
        delta,
        delta * 100 / old if old and delta != None else None,
        d.get("reason", ""),
        d.get("comment", ""),
        manual,
    )


@api.put("/properties/<pid>")
def save(pid):
    d = request.json
    data = d["data"]
    if isinstance(data, dict) and isinstance(data.get("private"), dict):
        # Ignore retired coordinates in draft queues made before migration 002.
        for key in ("lat", "lng"):
            data["private"].pop(key, None)
    require(re.fullmatch("[a-z0-9-]{12,50}", pid) and isinstance(data, dict))
    if not one("select id from properties where id=?", pid):
        require(d["version"] == 0, "Объект удалён", 409)
        run(
            "insert into properties(id,owner,status,version,created,updated,position) values(?,?,0,0,?,?,0)",
            pid,
            g.uid,
            now(),
            now(),
        )
    p, a = access(pid, True)
    own = a["role"] == "owner"
    if d.get("mutation") and d["mutation"] == p["mutation"]:
        return dict(version=p["version"])
    require(d["version"] == p["version"], "Объект изменён на другом устройстве", 409)
    require(set(data) <= set(a["mask"]) and set(data) <= set(groups))
    status = d.get("status", p["status"]) if own else p["status"]
    require(status in range(len(statuses)))
    if "price" in data:
        new = data["price"].get("price")
        if new != p["price"]:
            validate("price", data["price"])
            record(pid, p["price"], new, d)
            if (
                own
                and new != None
                and p["price"] == None
                and not one(
                    "select id from prices where pid=? and new is not null and manual=0 limit 1 offset 1",
                    pid,
                )
            ):
                if "terms" not in data:
                    old = one(
                        "select body from sections where pid=? and section='terms'", pid
                    )
                    data["terms"] = json.loads(old["body"]) if old else {}
                data["terms"].setdefault("initial", new)
    for k, value in data.items():
        if "notes" not in a["mask"]:
            previous = [
                json.loads(r["body"])
                for r in run(
                    "select body from sections where pid=? and section=? order by seq",
                    pid,
                    k,
                )
            ]
            for row in value if groups[k]["add"] else [value]:
                old = next((x for x in previous if x.get("_id") == row.get("_id")), {})
                hidden = lambda name: name.endswith("__note") or (
                    k == "rooms" and name == "comment"
                )
                require(not any(hidden(name) for name in row))
                row.update({name: v for name, v in old.items() if hidden(name)})
        run("delete from sections where pid=? and section=?", pid, k)
        for n, row in enumerate(value if groups[k]["add"] else [value]):
            validate(k, row)
            run(
                "insert into sections values(?,?,?,?)",
                pid,
                k,
                n,
                json.dumps(row, ensure_ascii=False, allow_nan=False),
            )
    for section, cols in dict(
        price=["price"],
        area=["area"],
        main=["rooms", "floor", "floors"],
        location=["city", "district", "metro"],
        address=["street"],
    ).items():
        if section in data:
            for col in cols:
                run(
                    f"update properties set {col}=? where id=?",
                    data[section].get(col),
                    pid,
                )
    run(
        "update properties set status=?,updated=?,version=version+1,position=?,mutation=? where id=?",
        status,
        now(),
        d.get("position", 0) if own else p["position"],
        d.get("mutation"),
        pid,
    )
    log(pid, "Создание" if not p["version"] else "Изменение анкеты")
    if not own:
        notify(p["owner"], "Общий объект изменён")
    else:
        for u in rows(
            "select recipient from grants where pid=? and recipient is not null and (expires=0 or expires>?)",
            pid,
            now(),
        ):
            notify(u["recipient"], "Общий объект изменён")
    return dict(version=p["version"] + 1, initial=data.get("terms", {}).get("initial"))


@api.delete("/properties/<pid>")
def delete(pid):
    access(pid, owner=True)
    run("delete from properties where id=?", pid)
    return {}


@api.post("/properties/<pid>/history")
def history(pid):
    _, a = access(pid, True)
    require("history" in a["mask"])
    d = request.json
    record(pid, float(d["old"]), float(d["new"]), d, True)
    log(pid, "Добавление цены")
    return {}


@api.post("/properties/<pid>/comments")
def comments(pid):
    _, a = access(pid)
    require("comments" in a["mask"] and a["role"] != "view")
    run(
        "insert into comments values(?,?,?,?)",
        pid,
        g.user["name"],
        now(),
        request.json["body"][:8000],
    )
    log(pid, "Комментарий")
    return {}


@api.post("/tasks")
@api.post("/properties/<pid>/tasks")
def task(pid=None):
    if pid:
        _, a = access(pid, True)
        require("tasks" in a["mask"])
    else:
        require(g.user["role"] != "personal")
    d = request.json
    tid = d.get("id") or token()
    person = None if pid else g.uid
    old = one("select * from tasks where id=?", tid)
    if old:
        require(old["pid"] == pid and old["person"] == person)
    elif d.get("id"):
        abort(404, "Задача не найдена")
    if d.get("delete"):
        run("delete from tasks where id=?", tid)
    else:
        due = int(d["due"])
        repeat = int(d.get("repeat", 0))
        done = bool(d.get("done"))
        require(
            0 < due < 1e11 and 0 <= repeat <= 36500 and d["title"].strip(),
            "Проверьте название и дату",
            400,
        )

        def store(key, when, complete):
            run(
                "insert or replace into tasks(id,pid,title,due,comment,priority,done,repeat,sent,person) values(?,?,?,?,?,?,?,?,0,?)",
                key,
                pid,
                d["title"][:300],
                when,
                d.get("comment", ""),
                d.get("priority", ""),
                complete,
                repeat,
                person,
            )

        if old and not old["done"] and done and repeat:
            next_id = digest("repeat:" + tid)
            if not one("select id from tasks where id=?", next_id):
                store(next_id, due + repeat * 86400, False)
        store(tid, due, done)
    if pid:
        log(pid, "Изменение задач")
    return {"id": tid}


@api.get("/tasks")
def tasks():
    require(g.user["role"] != "personal")
    result = []
    personal = rows("select * from tasks where person=? order by due", g.uid)
    if personal:
        result.append(dict(id=None, data={}, tasks=personal, role="owner"))
    for row in rows(
        "select distinct pid from tasks join properties on pid=properties.id where owner=? or pid in (select pid from grants where recipient=? and (expires=0 or expires>?))",
        g.uid,
        g.uid,
        now(),
    ):
        p = project(*access(row["pid"]), True)
        if "tasks" in p:
            result.append(
                dict(id=p["id"], data=p["data"], tasks=p["tasks"], role=p["role"])
            )
    return result


@api.route("/properties/<pid>/grants", methods=["GET", "POST"])
def grant(pid):
    require(g.user["role"] != "personal")
    p, a = access(pid, owner=True)
    if request.method == "GET":
        return dict(
            items=rows(
                "select grants.id,recipient,users.name,grants.role,mask,selection,expires,login from grants left join users on recipient=users.id where pid=? and (expires=0 or expires>?)",
                pid,
                now(),
            ),
            audit=rows(
                "select * from audit where pid=? order by rowid desc limit 100", pid
            ),
        )
    d = request.json
    if d.get("delete"):
        run("delete from grants where id=? and pid=?", d["delete"], pid)
        log(pid, "Отзыв доступа")
        return {}
    uid = d.get("recipient") or None
    role = d.get("role", "view") if uid else "view"
    require(role in ("edit", "comment", "view") and uid != g.uid)
    if uid:
        require(one("select id from users where id=? and role!='personal'", uid))
    mask = set(d["mask"])
    selection = d.get("selection")
    require(
        mask and mask <= set(labels) and isinstance(selection, list),
        "Выберите разделы и файлы",
        400,
    )
    if role == "comment":
        mask.add("comments")
    if d.get("mode") == "presentation":
        require(mask <= set(public + ["comments"]))
    if selection:
        available = {
            f["id"]
            for f in rows("select id,section from files where pid=?", pid)
            if f["section"] in mask
        }
        require(set(selection) <= available, "Проверьте выбранные файлы", 400)
    login = bool(uid or d.get("login") or mask - set(public))
    exp = int(d.get("expires", 0))
    require(not exp or exp > now(), "Выберите будущую дату", 400)
    key = None if uid else token()
    if uid:
        run("delete from grants where recipient=? and pid=?", uid, pid)
        notify(uid, "Открыт доступ к объекту")
    run(
        "insert into grants values(?,?,?,?,?,?,?,?,?)",
        token(),
        pid,
        uid,
        role,
        json.dumps(list(mask)),
        json.dumps(selection),
        digest(key) if key else None,
        exp,
        login,
    )
    log(pid, "Предоставление доступа")
    return dict(key=key, login=login)


@api.post("/link")
def link():
    k = request.json["key"]
    r = one("select pid from grants where secret=?", digest(k))
    require(r, "Ссылка недоступна", 404)
    p, a = access(r["pid"], secret=k)
    log(p["id"], "Просмотр по ссылке")
    return project(p, a)


@api.post("/properties/<pid>/files")
def upload(pid):
    p, a = access(pid, True)
    d = request.form
    section = d["section"]
    fid = d["id"]
    require(
        re.fullmatch("[a-z0-9-]{12,50}", fid)
        and section in a["mask"]
        and section in ("photos", "plan", "docs", "purchase", "meetings")
    )
    if one("select id from files where id=?", fid):
        return dict(id=fid)
    raw = request.files["file"].read()
    require(len(raw) <= 20 * 1024**2, "Максимум 20 МБ", 413)
    if (
        section in ("docs", "meetings")
        and raw.startswith(b"%PDF-")
        and b"%%EOF" in raw[-2048:]
    ):
        mime = "application/pdf"
        thumb = None
    else:
        raw, thumb = photo(raw)
        mime = "image/jpeg"
    total = (
        one(
            "select sum(length(content)+coalesce(length(thumb),0)) as n from files join properties on pid=properties.id where owner=?",
            p["owner"],
        )["n"]
        or 0
    )
    require(
        total + len(raw) + len(thumb or b"")
        <= int(os.getenv("QUOTA_MB", "4096")) * 1024**2,
        "Недостаточно места",
        413,
    )
    run(
        "insert into files values(?,?,?,?,?,?,?,0,?,?,?)",
        fid,
        pid,
        section,
        d.get("anchor", "")[:200],
        d["category"][:80],
        "",
        now(),
        mime,
        raw,
        thumb,
    )
    if a["selection"] != None:
        run(
            "update grants set selection=? where id=?",
            json.dumps(a["selection"] + [fid]),
            a["id"],
        )
    log(pid, "Загрузка файла")
    return dict(id=fid)


@api.patch("/properties/<pid>/files")
def update_file(pid):
    _, a = access(pid, True)
    for d in request.json:
        f = one("select id,section from files where id=? and pid=?", d["id"], pid)
        require(f and permitted(f, a))
        if d.get("delete"):
            run("delete from files where id=?", f["id"])
        else:
            if d.get("cover"):
                require(f["section"] == "photos")
                run("update files set cover=0 where pid=?", pid)
                run("update files set cover=1 where id=?", f["id"])
            if "sort" in d:
                run("update files set sort=? where id=?", int(d["sort"]), f["id"])
            if "caption" in d:
                run(
                    "update files set caption=? where id=?", d["caption"][:500], f["id"]
                )
    log(pid, "Изменение галереи")
    return {}


@api.get("/file/<ticket>")
def file(ticket):
    try:
        pid, fid, aid, uid = signer.loads(ticket, max_age=3600)
    except BadData:
        abort(403)
    if uid:
        require(uid == g.uid)
    if aid == "team":
        _, a = access(pid)
        require(a["id"] == "team")
    elif aid:
        a = one("select * from grants where id=? and pid=?", aid, pid)
        require(
            a
            and (not a["expires"] or a["expires"] > now())
            and (not a["login"] or g.uid)
            and (not a["recipient"] or a["recipient"] == g.uid)
        )
        for k in ("mask", "selection"):
            a[k] = json.loads(a[k])
    else:
        _, a = access(pid, owner=True)
    col = "thumb" if request.args.get("small") else "content"
    f = one(
        f"select id,section,mime,{col} as raw from files where id=? and pid=?", fid, pid
    )
    require(f and permitted(f, a))
    if f["section"] == "docs":
        log(pid, "Чтение документа")
    return send_file(
        BytesIO(f["raw"] or b""),
        mimetype=f["mime"],
        as_attachment=f["mime"] == "application/pdf",
        download_name="document.pdf" if f["mime"] == "application/pdf" else "photo.jpg",
    )


@api.post("/properties/<pid>/pdf")
def pdf(pid):
    from printing import render

    p, a = access(pid)
    d = request.json
    a["mask"] = list(set(a["mask"]) & set(d["mask"]))
    if d.get("mode") == "presentation":
        a["mask"] = list(set(a["mask"]) & set(public))
    a["selection"] = [
        x for x in d["selection"] if a["selection"] == None or x in a["selection"]
    ]
    log(pid, "Экспорт PDF")
    return Response(render(project(p, a), d.get("mode")), mimetype="application/pdf")
